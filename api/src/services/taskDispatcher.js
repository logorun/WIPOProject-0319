/**
 * Task Dispatcher - Redis任务分发服务
 * 
 * 功能:
 * - 任务入队/出队
 * - Worker注册/注销
 * - 任务状态同步
 * - 防止重复处理 (任务锁)
 * 
 * @author Inspector
 * @version 1.0.0
 */

const redis = require('redis');
const { v4: uuidv4 } = require('uuid');

class TaskDispatcher {
  constructor() {
    this.client = null;
    this.subscriber = null;
    this.publisher = null;
    this.connected = false;
    
    // Redis键前缀
    this.KEYS = {
      TASK_QUEUE: 'task:queue',
      TASK_LOCK: 'task:lock:',
      TASK_STATUS: 'task:status:',
      WORKERS: 'workers',
      WORKER_PREFIX: 'worker:',
      TASK_HISTORY: 'task:history:'
    };
    
    // 任务状态
    this.STATUS = {
      PENDING: 'pending',
      PROCESSING: 'processing',
      COMPLETED: 'completed',
      FAILED: 'failed',
      TIMEOUT: 'timeout'
    };
  }
  
  /**
   * 连接Redis
   */
  async connect() {
    if (this.connected) return;
    
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    
    try {
      // 主客户端
      this.client = redis.createClient({ url: redisUrl });
      await this.client.connect();
      
      // 发布者
      this.publisher = this.client.duplicate();
      await this.publisher.connect();
      
      // 订阅者
      this.subscriber = this.client.duplicate();
      await this.subscriber.connect();
      
      this.connected = true;
      console.log('[TaskDispatcher] Redis连接成功');
    } catch (error) {
      console.error('[TaskDispatcher] Redis连接失败:', error);
      throw error;
    }
  }
  
  /**
   * 任务入队
   * @param {Object} task - 任务对象
   * @returns {string} - 任务ID
   */
  async enqueue(task) {
    await this.connect();
    
    const taskId = task.id || uuidv4();
    const taskData = {
      id: taskId,
      type: task.type,
      data: task.data,
      priority: task.priority || 0,
      createdAt: Date.now(),
      status: this.STATUS.PENDING
    };
    
    try {
      // 添加到队列
      await this.client.lPush(
        this.KEYS.TASK_QUEUE,
        JSON.stringify(taskData)
      );
      
      // 设置任务状态
      await this.client.hSet(
        this.KEYS.TASK_STATUS + taskId,
        {
          status: this.STATUS.PENDING,
          createdAt: taskData.createdAt,
          data: JSON.stringify(taskData)
        }
      );
      
      // 发布任务创建事件
      await this.publisher.publish('task:created', JSON.stringify(taskData));
      
      console.log(`[TaskDispatcher] 任务入队: ${taskId}`);
      return taskId;
    } catch (error) {
      console.error('[TaskDispatcher] 任务入队失败:', error);
      throw error;
    }
  }
  
  /**
   * 任务出队 (Worker竞争)
   * @param {string} workerId - Worker ID
   * @param {number} timeout - 超时时间(秒)
   * @returns {Object|null} - 任务对象
   */
  async dequeue(workerId, timeout = 0) {
    await this.connect();
    
    try {
      // 阻塞式出队
      const result = await this.client.brPop(
        this.KEYS.TASK_QUEUE,
        timeout
      );
      
      if (!result) return null;
      
      const task = JSON.parse(result.element);
      
      // 尝试获取任务锁
      const lockAcquired = await this.acquireLock(task.id, workerId);
      
      if (!lockAcquired) {
        // 锁获取失败，重新入队
        await this.client.lPush(
          this.KEYS.TASK_QUEUE,
          JSON.stringify(task)
        );
        return null;
      }
      
      // 更新任务状态
      await this.client.hSet(
        this.KEYS.TASK_STATUS + task.id,
        {
          status: this.STATUS.PROCESSING,
          workerId: workerId,
          startedAt: Date.now()
        }
      );
      
      // 更新Worker当前任务
      await this.updateWorkerTask(workerId, task.id);
      
      console.log(`[TaskDispatcher] 任务出队: ${task.id} -> Worker: ${workerId}`);
      return task;
    } catch (error) {
      console.error('[TaskDispatcher] 任务出队失败:', error);
      return null;
    }
  }
  
  /**
   * 获取任务锁
   * @param {string} taskId - 任务ID
   * @param {string} workerId - Worker ID
   * @param {number} ttl - 锁过期时间(秒)
   * @returns {boolean} - 是否成功获取锁
   */
  async acquireLock(taskId, workerId, ttl = 300) {
    await this.connect();
    
    try {
      const lockKey = this.KEYS.TASK_LOCK + taskId;
      const result = await this.client.set(
        lockKey,
        workerId,
        {
          NX: true,  // 只在键不存在时设置
          EX: ttl    // 过期时间
        }
      );
      
      return result === 'OK';
    } catch (error) {
      console.error('[TaskDispatcher] 获取任务锁失败:', error);
      return false;
    }
  }
  
  /**
   * 释放任务锁
   * @param {string} taskId - 任务ID
   * @param {string} workerId - Worker ID
   */
  async releaseLock(taskId, workerId) {
    await this.connect();
    
    try {
      const lockKey = this.KEYS.TASK_LOCK + taskId;
      const currentWorker = await this.client.get(lockKey);
      
      // 只有锁的持有者才能释放
      if (currentWorker === workerId) {
        await this.client.del(lockKey);
        console.log(`[TaskDispatcher] 任务锁释放: ${taskId}`);
      }
    } catch (error) {
      console.error('[TaskDispatcher] 释放任务锁失败:', error);
    }
  }
  
  /**
   * Worker注册
   * @param {string} workerId - Worker ID
   * @param {Object} metadata - Worker元数据
   */
  async registerWorker(workerId, metadata = {}) {
    await this.connect();
    
    try {
      const workerData = {
        id: workerId,
        status: 'active',
        lastHeartbeat: Date.now(),
        currentTask: null,
        ...metadata
      };
      
      await this.client.hSet(
        this.KEYS.WORKERS,
        workerId,
        JSON.stringify(workerData)
      );
      
      console.log(`[TaskDispatcher] Worker注册: ${workerId}`);
    } catch (error) {
      console.error('[TaskDispatcher] Worker注册失败:', error);
    }
  }
  
  /**
   * Worker注销
   * @param {string} workerId - Worker ID
   */
  async unregisterWorker(workerId) {
    await this.connect();
    
    try {
      await this.client.hDel(this.KEYS.WORKERS, workerId);
      console.log(`[TaskDispatcher] Worker注销: ${workerId}`);
    } catch (error) {
      console.error('[TaskDispatcher] Worker注销失败:', error);
    }
  }
  
  /**
   * Worker心跳
   * @param {string} workerId - Worker ID
   */
  async workerHeartbeat(workerId) {
    await this.connect();
    
    try {
      const workerData = await this.client.hGet(this.KEYS.WORKERS, workerId);
      
      if (workerData) {
        const data = JSON.parse(workerData);
        data.lastHeartbeat = Date.now();
        
        await this.client.hSet(
          this.KEYS.WORKERS,
          workerId,
          JSON.stringify(data)
        );
      }
    } catch (error) {
      console.error('[TaskDispatcher] Worker心跳失败:', error);
    }
  }
  
  /**
   * 更新Worker当前任务
   * @param {string} workerId - Worker ID
   * @param {string} taskId - 任务ID
   */
  async updateWorkerTask(workerId, taskId) {
    await this.connect();
    
    try {
      const workerData = await this.client.hGet(this.KEYS.WORKERS, workerId);
      
      if (workerData) {
        const data = JSON.parse(workerData);
        data.currentTask = taskId;
        
        await this.client.hSet(
          this.KEYS.WORKERS,
          workerId,
          JSON.stringify(data)
        );
      }
    } catch (error) {
      console.error('[TaskDispatcher] 更新Worker任务失败:', error);
    }
  }
  
  /**
   * 完成任务
   * @param {string} taskId - 任务ID
   * @param {string} workerId - Worker ID
   * @param {Object} result - 任务结果
   */
  async completeTask(taskId, workerId, result = {}) {
    await this.connect();
    
    try {
      // 更新任务状态
      await this.client.hSet(
        this.KEYS.TASK_STATUS + taskId,
        {
          status: this.STATUS.COMPLETED,
          completedAt: Date.now(),
          result: JSON.stringify(result)
        }
      );
      
      // 释放任务锁
      await this.releaseLock(taskId, workerId);
      
      // 清空Worker当前任务
      await this.updateWorkerTask(workerId, null);
      
      // 添加到历史记录
      await this.client.lPush(
        this.KEYS.TASK_HISTORY + workerId,
        JSON.stringify({
          taskId,
          status: this.STATUS.COMPLETED,
          completedAt: Date.now()
        })
      );
      
      // 发布任务完成事件
      await this.publisher.publish('task:completed', JSON.stringify({ taskId, workerId, result }));
      
      console.log(`[TaskDispatcher] 任务完成: ${taskId}`);
    } catch (error) {
      console.error('[TaskDispatcher] 完成任务失败:', error);
    }
  }
  
  /**
   * 任务失败
   * @param {string} taskId - 任务ID
   * @param {string} workerId - Worker ID
   * @param {Error} error - 错误对象
   */
  async failTask(taskId, workerId, error) {
    await this.connect();
    
    try {
      // 更新任务状态
      await this.client.hSet(
        this.KEYS.TASK_STATUS + taskId,
        {
          status: this.STATUS.FAILED,
          failedAt: Date.now(),
          error: error.message
        }
      );
      
      // 释放任务锁
      await this.releaseLock(taskId, workerId);
      
      // 清空Worker当前任务
      await this.updateWorkerTask(workerId, null);
      
      // 发布任务失败事件
      await this.publisher.publish('task:failed', JSON.stringify({ taskId, workerId, error: error.message }));
      
      console.log(`[TaskDispatcher] 任务失败: ${taskId} - ${error.message}`);
    } catch (err) {
      console.error('[TaskDispatcher] 标记任务失败失败:', err);
    }
  }
  
  /**
   * 获取任务状态
   * @param {string} taskId - 任务ID
   * @returns {Object|null} - 任务状态
   */
  async getTaskStatus(taskId) {
    await this.connect();
    
    try {
      const status = await this.client.hGetAll(this.KEYS.TASK_STATUS + taskId);
      return status || null;
    } catch (error) {
      console.error('[TaskDispatcher] 获取任务状态失败:', error);
      return null;
    }
  }
  
  /**
   * 获取所有Worker状态
   * @returns {Array} - Worker列表
   */
  async getAllWorkers() {
    await this.connect();
    
    try {
      const workers = await this.client.hGetAll(this.KEYS.WORKERS);
      return Object.values(workers).map(w => JSON.parse(w));
    } catch (error) {
      console.error('[TaskDispatcher] 获取Worker列表失败:', error);
      return [];
    }
  }
  
  /**
   * 获取队列长度
   * @returns {number} - 队列长度
   */
  async getQueueLength() {
    await this.connect();
    
    try {
      return await this.client.lLen(this.KEYS.TASK_QUEUE);
    } catch (error) {
      console.error('[TaskDispatcher] 获取队列长度失败:', error);
      return 0;
    }
  }
  
  /**
   * 清理过期Worker (心跳超时)
   * @param {number} timeout - 超时时间(毫秒)
   */
  async cleanupWorkers(timeout = 60000) {
    await this.connect();
    
    try {
      const workers = await this.getAllWorkers();
      const now = Date.now();
      
      for (const worker of workers) {
        if (now - worker.lastHeartbeat > timeout) {
          await this.unregisterWorker(worker.id);
          console.log(`[TaskDispatcher] 清理过期Worker: ${worker.id}`);
        }
      }
    } catch (error) {
      console.error('[TaskDispatcher] 清理Worker失败:', error);
    }
  }
  
  /**
   * 关闭连接
   */
  async disconnect() {
    if (this.client) await this.client.quit();
    if (this.publisher) await this.publisher.quit();
    if (this.subscriber) await this.subscriber.quit();
    
    this.connected = false;
    console.log('[TaskDispatcher] Redis连接关闭');
  }
}

// 单例导出
const taskDispatcher = new TaskDispatcher();

module.exports = {
  TaskDispatcher,
  taskDispatcher
};
