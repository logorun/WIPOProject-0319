/**
 * Worker管理API路由
 * 
 * 端点:
 * - GET  /api/v1/worker/status     - 获取所有Worker状态
 * - POST /api/v1/worker/add        - 添加Worker
 * - POST /api/v1/worker/:id/remove - 移除Worker
 * - POST /api/v1/worker/:id/pause  - 暂停Worker
 * - POST /api/v1/worker/:id/resume - 恢复Worker
 * 
 * @author Inspector
 * @version 1.0.0
 */

const express = require('express');
const router = express.Router();
const { taskDispatcher } = require('../services/taskDispatcher');

/**
 * GET /api/v1/worker/status
 * 获取所有Worker状态
 */
router.get('/status', async (req, res) => {
  try {
    const workers = await taskDispatcher.getAllWorkers();
    const queueLength = await taskDispatcher.getQueueLength();
    
    res.json({
      success: true,
      data: {
        workers: workers,
        queueLength: queueLength,
        timestamp: Date.now()
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 获取状态失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /api/v1/worker/add
 * 添加Worker
 */
router.post('/add', async (req, res) => {
  try {
    const { workerId, metadata } = req.body;
    
    if (!workerId) {
      return res.status(400).json({
        success: false,
        error: 'workerId is required'
      });
    }
    
    await taskDispatcher.registerWorker(workerId, metadata || {});
    
    res.json({
      success: true,
      message: `Worker ${workerId} registered successfully`,
      data: {
        workerId: workerId,
        registeredAt: Date.now()
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 添加Worker失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /api/v1/worker/:id/remove
 * 移除Worker
 */
router.post('/:id/remove', async (req, res) => {
  try {
    const { id } = req.params;
    
    await taskDispatcher.unregisterWorker(id);
    
    res.json({
      success: true,
      message: `Worker ${id} removed successfully`,
      data: {
        workerId: id,
        removedAt: Date.now()
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 移除Worker失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /api/v1/worker/:id/pause
 * 暂停Worker
 */
router.post('/:id/pause', async (req, res) => {
  try {
    const { id } = req.params;
    
    // TODO: 实现暂停逻辑
    // 当前版本：更新Worker状态为paused
    const workers = await taskDispatcher.getAllWorkers();
    const worker = workers.find(w => w.id === id);
    
    if (!worker) {
      return res.status(404).json({
        success: false,
        error: `Worker ${id} not found`
      });
    }
    
    // 更新状态
    worker.status = 'paused';
    await taskDispatcher.registerWorker(id, worker);
    
    res.json({
      success: true,
      message: `Worker ${id} paused successfully`,
      data: {
        workerId: id,
        status: 'paused',
        pausedAt: Date.now()
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 暂停Worker失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /api/v1/worker/:id/resume
 * 恢复Worker
 */
router.post('/:id/resume', async (req, res) => {
  try {
    const { id } = req.params;
    
    // TODO: 实现恢复逻辑
    // 当前版本：更新Worker状态为active
    const workers = await taskDispatcher.getAllWorkers();
    const worker = workers.find(w => w.id === id);
    
    if (!worker) {
      return res.status(404).json({
        success: false,
        error: `Worker ${id} not found`
      });
    }
    
    // 更新状态
    worker.status = 'active';
    await taskDispatcher.registerWorker(id, worker);
    
    res.json({
      success: true,
      message: `Worker ${id} resumed successfully`,
      data: {
        workerId: id,
        status: 'active',
        resumedAt: Date.now()
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 恢复Worker失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /api/v1/worker/scale
 * 扩展/收缩Worker池 (多Worker架构)
 * 
 * Body: { targetCount: number } (2-10)
 */
router.post('/scale', async (req, res) => {
  try {
    const { targetCount } = req.body;
    
    // 验证参数
    if (typeof targetCount !== 'number' || targetCount < 2 || targetCount > 10) {
      return res.status(400).json({
        success: false,
        error: 'targetCount must be a number between 2 and 10'
      });
    }
    
    // 获取Master实例并扩展
    const { getMaster } = require('../../master/master.js');
    const master = getMaster();
    
    if (!master.isRunning) {
      return res.status(503).json({
        success: false,
        error: 'Master process is not running. Start it first: node api/master/master.js'
      });
    }
    
    const newCount = await master.scaleWorkers(targetCount);
    
    res.json({
      success: true,
      message: `Worker pool scaled to ${newCount} workers`,
      data: {
        previousCount: master.workerRegistry?.size || targetCount,
        currentCount: newCount,
        minWorkers: master.minWorkers,
        maxWorkers: master.maxWorkers
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 扩展Worker失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/v1/worker/master/status
 * 获取Master进程状态 (多Worker架构)
 */
router.get('/master/status', async (req, res) => {
  try {
    const { getMaster } = require('../../master/master.js');
    const master = getMaster();
    
    const status = master.getStatus();
    
    res.json({
      success: true,
      data: status
    });
  } catch (error) {
    console.error('[WorkerAPI] 获取Master状态失败:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      hint: 'Master process may not be running. Start it first: node api/master/master.js'
    });
  }
});

/**
 * GET /api/v1/worker/logs/aggregate
 * 聚合所有Worker日志 (实时任务同步)
 * 
 * 注意: 此路由必须在 /:id/logs 之前定义
 */
router.get('/logs/aggregate', async (req, res) => {
  try {
    const { limit = 100 } = req.query;
    
    // 获取所有活跃Worker
    const workers = await taskDispatcher.getAllWorkers();
    
    // 从每个Worker收集日志
    const redis = require('redis');
    const client = redis.createClient({
      url: process.env.REDIS_URL || 'redis://localhost:6379'
    });
    
    await client.connect();
    
    const allLogs = [];
    
    for (const worker of workers) {
      const historyKey = `task:history:${worker.id}`;
      const logs = await client.lRange(historyKey, 0, 20);
      
      logs.forEach(logStr => {
        try {
          const log = JSON.parse(logStr);
          allLogs.push({
            timestamp: log.completedAt || Date.now(),
            workerId: worker.id,
            level: log.status === 'completed' ? 'SUCCESS' : (log.status === 'failed' ? 'ERROR' : 'INFO'),
            message: log.status === 'completed' 
              ? `Task ${log.taskId} completed`
              : `Task ${log.taskId} failed`,
            taskId: log.taskId
          });
        } catch (e) {
          // Skip invalid logs
        }
      });
    }
    
    await client.quit();
    
    // 按时间排序并限制数量
    const sortedLogs = allLogs
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, parseInt(limit));
    
    res.json({
      success: true,
      data: {
        logs: sortedLogs,
        total: sortedLogs.length,
        workers: workers.length
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 获取聚合日志失败:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      data: {
        logs: [],
        total: 0,
        workers: 0
      }
    });
  }
});

/**
 * GET /api/v1/worker/:id/logs
 * 获取Worker日志 (实时任务同步)
 * 
 * Query params:
 * - limit: 日志条数 (default: 50)
 * - level: 过滤级别 (info|warn|error|all)
 */
router.get('/:id/logs', async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 50, level = 'all' } = req.query;
    
    // 从Redis获取Worker任务历史
    const redis = require('redis');
    const client = redis.createClient({
      url: process.env.REDIS_URL || 'redis://localhost:6379'
    });
    
    await client.connect();
    
    const historyKey = `task:history:${id}`;
    const logs = await client.lRange(historyKey, 0, parseInt(limit) - 1);
    await client.quit();
    
    // 解析日志并格式化
    const formattedLogs = logs.map(logStr => {
      try {
        const log = JSON.parse(logStr);
        return {
          timestamp: log.completedAt || Date.now(),
          workerId: id,
          level: log.status === 'completed' ? 'SUCCESS' : (log.status === 'failed' ? 'ERROR' : 'INFO'),
          message: log.status === 'completed' 
            ? `Task ${log.taskId} completed successfully`
            : `Task ${log.taskId} failed: ${log.error || 'Unknown error'}`,
          taskId: log.taskId,
          status: log.status
        };
      } catch (e) {
        return {
          timestamp: Date.now(),
          workerId: id,
          level: 'INFO',
          message: logStr
        };
      }
    });
    
    // 过滤级别
    const filteredLogs = level === 'all' 
      ? formattedLogs 
      : formattedLogs.filter(log => log.level === level.toUpperCase());
    
    res.json({
      success: true,
      data: {
        workerId: id,
        logs: filteredLogs,
        total: filteredLogs.length
      }
    });
  } catch (error) {
    console.error('[WorkerAPI] 获取Worker日志失败:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      data: {
        workerId: req.params.id,
        logs: [],
        total: 0
      }
    });
  }
});

/**
 * GET /api/v1/worker/:id/status
 * 获取单个Worker状态
 */
router.get('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const workers = await taskDispatcher.getAllWorkers();
    const worker = workers.find(w => w.id === id);
    
    if (!worker) {
      return res.status(404).json({
        success: false,
        error: `Worker ${id} not found`
      });
    }
    
    res.json({
      success: true,
      data: worker
    });
  } catch (error) {
    console.error('[WorkerAPI] 获取Worker状态失败:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

module.exports = router;
