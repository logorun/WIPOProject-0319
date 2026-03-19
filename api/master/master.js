/**
 * Master Process - 多Worker架构管理器
 * 
 * 职责:
 * - Worker生命周期管理 (启动/停止/扩展)
 * - 任务调度 (从数据库加载pending任务到Redis队列)
 * - 健康监控 (心跳检测)
 * - 自动重启策略
 * 
 * @author Reviewer
 * @version 1.0.0
 */

const childProcess = require('child_process');
const path = require('path');
const { taskDB } = require('../src/models/database');
const { taskDispatcher } = require('../src/services/taskDispatcher');
const { queryQueue } = require('../src/services/queueService');
const { Logger } = require('../src/utils/logger');

const logger = new Logger('master');

class MasterProcess {
  constructor(config = {}) {
    this.workerRegistry = new Map();  // workerId -> WorkerInfo
    this.minWorkers = config.minWorkers || 2;
    this.maxWorkers = config.maxWorkers || 10;
    this.heartbeatInterval = config.heartbeatInterval || 5000;
    this.heartbeatTimeout = config.heartbeatTimeout || 15000;
    this.isRunning = false;
    this.schedulerInterval = null;
    this.healthCheckInterval = null;
  }

  /**
   * 启动Master进程
   */
  async start() {
    if (this.isRunning) {
      logger.warn('Master is already running');
      return;
    }

    logger.info('Starting Master process...', {
      minWorkers: this.minWorkers,
      maxWorkers: this.maxWorkers
    });

    this.isRunning = true;

    // 初始化Worker池
    await this.initializeWorkers();

    // 启动健康监控
    this.startHealthMonitor();

    // 启动任务调度器
    this.startTaskScheduler();

    logger.info('Master process started successfully', {
      workerCount: this.workerRegistry.size
    });
  }

  /**
   * 初始化Worker池
   */
  async initializeWorkers() {
    logger.info('Initializing worker pool...', { count: this.minWorkers });
    
    for (let i = 0; i < this.minWorkers; i++) {
      await this.spawnWorker();
    }
  }

  /**
   * 生成新Worker
   */
  async spawnWorker() {
    const workerId = `worker-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    
    logger.info('Spawning worker...', { workerId });

    const workerProcess = childProcess.fork(
      path.join(__dirname, '../worker/worker-process.js'),
      [],
      {
        env: { 
          ...process.env, 
          WORKER_ID: workerId,
          WORKER_MAX_TASKS: process.env.WORKER_MAX_TASKS || '100'
        },
        stdio: ['pipe', 'pipe', 'pipe', 'ipc']
      }
    );

    // 注册Worker信息
    this.workerRegistry.set(workerId, {
      process: workerProcess,
      status: 'idle',
      lastHeartbeat: Date.now(),
      tasksCompleted: 0,
      errors: 0,
      currentTask: null,
      startTime: Date.now()
    });

    // 处理Worker消息
    workerProcess.on('message', (msg) => this.handleWorkerMessage(workerId, msg));

    // 处理Worker退出
    workerProcess.on('exit', (code, signal) => this.handleWorkerExit(workerId, code, signal));

    // 处理Worker错误
    workerProcess.on('error', (error) => {
      logger.error('Worker process error', { workerId, error: error.message });
    });

    // 注册到taskDispatcher
    try {
      await taskDispatcher.registerWorker(workerId, {
        pid: workerProcess.pid,
        startTime: Date.now()
      });
    } catch (err) {
      logger.warn('Failed to register worker with taskDispatcher', { 
        workerId, 
        error: err.message 
      });
    }

    logger.info('Worker spawned successfully', { 
      workerId, 
      pid: workerProcess.pid,
      totalWorkers: this.workerRegistry.size
    });

    return workerId;
  }

  /**
   * 停止Worker
   */
  async stopWorker(workerId, timeout = 10000) {
    const worker = this.workerRegistry.get(workerId);
    if (!worker) {
      logger.warn('Worker not found', { workerId });
      return false;
    }

    logger.info('Stopping worker...', { workerId });

    // 发送关闭信号
    worker.process.send({ type: 'shutdown' });

    // 等待Worker退出
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      if (!this.workerRegistry.has(workerId) || worker.process.killed) {
        break;
      }
      await new Promise(r => setTimeout(r, 500));
    }

    // 强制杀死
    if (this.workerRegistry.has(workerId) && !worker.process.killed) {
      logger.warn('Force killing worker', { workerId });
      worker.process.kill('SIGKILL');
    }

    return true;
  }

  /**
   * 扩展Worker池
   */
  async scaleWorkers(targetCount) {
    if (targetCount < this.minWorkers || targetCount > this.maxWorkers) {
      throw new Error(`Worker count must be between ${this.minWorkers} and ${this.maxWorkers}`);
    }

    const currentCount = this.workerRegistry.size;
    logger.info('Scaling workers...', { current: currentCount, target: targetCount });

    if (targetCount > currentCount) {
      // 扩展
      for (let i = 0; i < targetCount - currentCount; i++) {
        await this.spawnWorker();
      }
    } else if (targetCount < currentCount) {
      // 收缩
      const workers = Array.from(this.workerRegistry.keys()).slice(targetCount);
      for (const workerId of workers) {
        await this.stopWorker(workerId);
      }
    }

    logger.info('Worker pool scaled', { 
      previous: currentCount, 
      current: this.workerRegistry.size 
    });

    return this.workerRegistry.size;
  }

  /**
   * 处理Worker消息
   */
  handleWorkerMessage(workerId, msg) {
    const worker = this.workerRegistry.get(workerId);
    if (!worker) return;

    switch (msg.type) {
      case 'register':
        logger.info('Worker registered', { workerId, pid: msg.pid });
        worker.status = 'idle';
        worker.pid = msg.pid;
        break;

      case 'heartbeat':
        worker.lastHeartbeat = Date.now();
        worker.status = msg.status || worker.status;
        worker.currentTask = msg.currentTask || null;
        break;

      case 'task_start':
        worker.status = 'busy';
        worker.currentTask = msg.taskId;
        logger.debug('Worker started task', { workerId, taskId: msg.taskId });
        break;

      case 'task_complete':
        worker.status = 'idle';
        worker.currentTask = null;
        worker.tasksCompleted++;
        logger.info('Worker completed task', { 
          workerId, 
          taskId: msg.taskId,
          totalCompleted: worker.tasksCompleted 
        });
        break;

      case 'task_error':
        worker.status = 'idle';
        worker.currentTask = null;
        worker.errors++;
        logger.error('Worker task error', { 
          workerId, 
          taskId: msg.taskId, 
          error: msg.error,
          totalErrors: worker.errors 
        });
        break;

      default:
        logger.debug('Unknown worker message', { workerId, type: msg.type });
    }
  }

  /**
   * 处理Worker退出
   */
  async handleWorkerExit(workerId, code, signal) {
    const worker = this.workerRegistry.get(workerId);
    
    logger.error('Worker exited', { 
      workerId, 
      exitCode: code, 
      signal,
      wasRunning: this.isRunning
    });

    // 从注册表移除
    this.workerRegistry.delete(workerId);

    // 注销taskDispatcher
    try {
      await taskDispatcher.unregisterWorker(workerId);
    } catch (err) {
      logger.warn('Failed to unregister worker', { workerId, error: err.message });
    }

    // 如果Master还在运行且非正常退出，自动重启
    if (this.isRunning && code !== 0) {
      logger.info('Auto-restarting worker...', { workerId });
      await new Promise(r => setTimeout(r, 1000)); // 等待1秒
      await this.spawnWorker();
    }
  }

  /**
   * 启动健康监控
   */
  startHealthMonitor() {
    logger.info('Starting health monitor...', { 
      interval: this.heartbeatInterval,
      timeout: this.heartbeatTimeout 
    });

    this.healthCheckInterval = setInterval(() => {
      const now = Date.now();
      
      for (const [workerId, worker] of this.workerRegistry) {
        const timeSinceLastHeartbeat = now - worker.lastHeartbeat;
        
        if (timeSinceLastHeartbeat > this.heartbeatTimeout) {
          logger.warn('Worker heartbeat timeout, restarting...', { 
            workerId,
            timeSinceLastHeartbeat,
            timeout: this.heartbeatTimeout
          });
          this.restartWorker(workerId);
        }
      }

      // 清理taskDispatcher中的过期Worker
      taskDispatcher.cleanupWorkers(this.heartbeatTimeout).catch(err => {
        logger.debug('cleanupWorkers error', { error: err.message });
      });
    }, this.heartbeatInterval);
  }

  /**
   * 重启Worker
   */
  async restartWorker(workerId) {
    const worker = this.workerRegistry.get(workerId);
    if (!worker) return;

    logger.info('Restarting worker...', { workerId });

    // 强制杀死
    if (!worker.process.killed) {
      worker.process.kill('SIGKILL');
    }

    // 等待退出处理完成
    await new Promise(r => setTimeout(r, 500));
  }

  /**
   * 启动任务调度器
   */
  startTaskScheduler() {
    logger.info('Starting task scheduler...');

    this.schedulerInterval = setInterval(async () => {
      try {
        await this.scheduleTasks();
      } catch (error) {
        logger.error('Task scheduler error', { error: error.message });
      }
    }, 5000); // 每5秒调度一次
  }

  /**
   * 调度任务
   */
  async scheduleTasks() {
    try {
      // 从数据库获取pending任务
      const pendingTasks = await taskDB.getPendingTasks(100);
      
      if (pendingTasks.length === 0) {
        return;
      }

      logger.debug('Scheduling tasks', { count: pendingTasks.length });

      for (const task of pendingTasks) {
        try {
          // 检查任务是否已在队列中
          const existingJob = await queryQueue.getJob(task.id);
          if (existingJob) {
            continue; // 已在队列中，跳过
          }

          // 添加到Bull队列
          await queryQueue.add('query', {
            taskId: task.id,
            trademarks: task.trademarks
          }, {
            priority: 11 - (task.priority || 5),
            jobId: task.id
          });

          logger.debug('Task scheduled to queue', { taskId: task.id });
        } catch (err) {
          logger.warn('Failed to schedule task', { 
            taskId: task.id, 
            error: err.message 
          });
        }
      }
    } catch (error) {
      logger.error('Schedule tasks error', { error: error.message });
    }
  }

  /**
   * 获取Worker状态
   */
  getStatus() {
    const workers = Array.from(this.workerRegistry.entries()).map(([id, info]) => ({
      id,
      pid: info.pid || info.process.pid,
      status: info.status,
      currentTask: info.currentTask,
      tasksCompleted: info.tasksCompleted,
      errors: info.errors,
      uptime: Date.now() - info.startTime,
      lastHeartbeat: info.lastHeartbeat
    }));

    return {
      isRunning: this.isRunning,
      workerCount: workers.length,
      minWorkers: this.minWorkers,
      maxWorkers: this.maxWorkers,
      workers
    };
  }

  /**
   * 优雅关闭
   */
  async shutdown() {
    logger.info('Shutting down Master process...');

    this.isRunning = false;

    // 停止调度器
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
    }

    // 停止健康监控
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }

    // 停止所有Worker
    const stopPromises = Array.from(this.workerRegistry.keys()).map(workerId => 
      this.stopWorker(workerId, 10000)
    );

    await Promise.allSettled(stopPromises);

    logger.info('Master process shutdown complete');
  }
}

// 单例导出
let masterInstance = null;

const getMaster = (config) => {
  if (!masterInstance) {
    masterInstance = new MasterProcess(config);
  }
  return masterInstance;
};

// 命令行启动
if (require.main === module) {
  const master = getMaster({
    minWorkers: parseInt(process.env.MIN_WORKERS) || 2,
    maxWorkers: parseInt(process.env.MAX_WORKERS) || 10
  });

  master.start().catch(error => {
    console.error('Failed to start Master:', error);
    process.exit(1);
  });

  // 优雅关闭
  process.on('SIGTERM', () => master.shutdown());
  process.on('SIGINT', () => master.shutdown());
}

module.exports = {
  MasterProcess,
  getMaster
};
