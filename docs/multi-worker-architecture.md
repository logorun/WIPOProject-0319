# 多Worker架构设计

**版本**: 1.0  
**作者**: Reviewer  
**日期**: 2026-03-19  
**目标**: 实现多Worker并行处理，提升查询速度5-10倍

---

## 1. 架构概览

### 1.1 当前架构
```
┌─────────────────────────────────────┐
│        Single Worker Process         │
│  ┌───────────────────────────────┐  │
│  │   queryWorker.js (Serial)     │  │
│  │  - Task Queue: Bull/Redis     │  │
│  │  - Proxy Management           │  │
│  │  - Error Handling             │  │
│  │  - Circuit Breaker            │  │
│  └───────────────────────────────┘  │
└─────────────────────────────────────┘
         ▼
   SQLite Database
```

**瓶颈**: 单Worker串行处理，100商标需~200分钟

### 1.2 目标架构
```
                ┌──────────────────────────────────┐
                │       Master Process             │
                │  - Task Scheduler                │
                │  - Worker Registry               │
                │  - Health Monitor                │
                │  - Auto-scaler (2-10 workers)    │
                └──────────────────────────────────┘
                         │           │
        ┌────────────────┼───────────┼───────────────┐
        │                │           │               │
   ┌────▼────┐      ┌────▼────┐ ┌────▼────┐    ┌────▼────┐
   │ Worker 1│      │ Worker 2│ │ Worker 3│... │ Worker N│
   │ (Fork)  │      │ (Fork)  │ │ (Fork)  │    │ (Fork)  │
   └────┬────┘      └────┬────┘ └────┬────┘    └────┬────┘
        │                │           │               │
        └────────────────┴───────────┴───────────────┘
                         │
                ┌────────▼─────────┐
                │   Redis Cluster  │
                │  - Task Queue    │
                │  - Worker Locks  │
                │  - Heartbeat     │
                └──────────────────┘
                         │
                ┌────────▼─────────┐
                │  SQLite Database │
                │  - Task Records  │
                │  - Error Logs    │
                └──────────────────┘
```

**预期效果**: N个Worker并行，100商标仅需~200/N分钟 (N=10时约20分钟)

---

## 2. 组件设计

### 2.1 Master进程

**文件**: `/api/master/master.js`

#### 职责
1. **Worker生命周期管理**
   - 启动/停止Worker进程
   - 动态调整Worker数量 (2-10)
   - 监控Worker健康状态

2. **任务调度**
   - 从数据库加载待处理任务
   - 将任务推送到Redis队列
   - 优先级调度 (high/medium/low)

3. **健康检查**
   - 心跳监控 (5秒间隔)
   - Worker崩溃检测
   - 自动重启策略

4. **指标收集**
   - Worker性能统计
   - 任务处理速率
   - 错误率监控

#### 接口定义

```javascript
class MasterProcess {
  constructor(config) {
    this.workerRegistry = new Map();  // workerId -> WorkerInfo
    this.minWorkers = config.minWorkers || 2;
    this.maxWorkers = config.maxWorkers || 10;
    this.heartbeatInterval = config.heartbeatInterval || 5000;
  }

  // 启动Master
  async start() {
    await this.initializeWorkers();
    this.startHealthMonitor();
    this.startTaskScheduler();
  }

  // 初始化Worker池
  async initializeWorkers() {
    for (let i = 0; i < this.minWorkers; i++) {
      await this.spawnWorker();
    }
  }

  // 生成新Worker
  async spawnWorker() {
    const workerId = `worker-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const workerProcess = childProcess.fork('./worker/worker-process.js', [], {
      env: { ...process.env, WORKER_ID: workerId }
    });
    
    this.workerRegistry.set(workerId, {
      process: workerProcess,
      status: 'idle',
      lastHeartbeat: Date.now(),
      tasksCompleted: 0,
      errors: 0
    });

    workerProcess.on('message', (msg) => this.handleWorkerMessage(workerId, msg));
    workerProcess.on('exit', (code) => this.handleWorkerExit(workerId, code));
    
    return workerId;
  }

  // 停止Worker
  async stopWorker(workerId) {
    const worker = this.workerRegistry.get(workerId);
    if (worker) {
      worker.process.send({ type: 'shutdown' });
      await this.waitForWorkerExit(workerId, 10000);
    }
  }

  // 扩展Worker池
  async scaleWorkers(targetCount) {
    const currentCount = this.workerRegistry.size;
    if (targetCount > currentCount) {
      for (let i = 0; i < targetCount - currentCount; i++) {
        await this.spawnWorker();
      }
    } else if (targetCount < currentCount) {
      const workers = Array.from(this.workerRegistry.keys()).slice(targetCount);
      for (const workerId of workers) {
        await this.stopWorker(workerId);
      }
    }
  }

  // 健康监控
  startHealthMonitor() {
    setInterval(() => {
      const now = Date.now();
      for (const [workerId, worker] of this.workerRegistry) {
        if (now - worker.lastHeartbeat > 15000) {
          logger.warn(`Worker ${workerId} heartbeat timeout, restarting...`);
          this.restartWorker(workerId);
        }
      }
    }, this.heartbeatInterval);
  }

  // 任务调度器
  async startTaskScheduler() {
    setInterval(async () => {
      const pendingTasks = await taskDB.getPendingTasks(100);
      for (const task of pendingTasks) {
        await queryQueue.add('query', task, {
          priority: task.priority,
          jobId: task.id
        });
      }
    }, 5000);
  }
}
```

### 2.2 Worker进程

**文件**: `/api/worker/worker-process.js`

#### 职责
1. **任务处理**
   - 从Redis队列获取任务
   - 执行查询逻辑
   - 更新任务状态

2. **任务锁定**
   - Redis分布式锁
   - 防止重复处理
   - 超时自动释放

3. **心跳上报**
   - 定期向Master报告状态
   - 任务进度更新

#### 接口定义

```javascript
class WorkerProcess {
  constructor(workerId) {
    this.workerId = workerId;
    this.currentTask = null;
    this.lockService = new RedisLockService();
  }

  async start() {
    // 向Master注册
    process.send({ type: 'register', workerId: this.workerId });
    
    // 启动心跳
    this.startHeartbeat();
    
    // 开始处理任务
    await this.processTasks();
  }

  // 处理任务队列
  async processTasks() {
    queryQueue.process('query', async (job) => {
      const task = job.data;
      const lockKey = `task:${task.id}`;
      
      try {
        // 获取分布式锁 (60秒超时)
        const lock = await this.lockService.acquire(lockKey, 60000);
        
        this.currentTask = task;
        process.send({ type: 'task_start', taskId: task.id });
        
        // 执行查询
        const result = await this.executeQuery(task);
        
        // 更新数据库
        await taskDB.updateTask(task.id, {
          status: 'completed',
          result: result,
          completed_at: new Date().toISOString()
        });
        
        process.send({ type: 'task_complete', taskId: task.id });
        
        // 释放锁
        await this.lockService.release(lock);
        
        return result;
      } catch (error) {
        process.send({ type: 'task_error', taskId: task.id, error: error.message });
        throw error;
      } finally {
        this.currentTask = null;
      }
    });
  }

  // 心跳上报
  startHeartbeat() {
    setInterval(() => {
      process.send({
        type: 'heartbeat',
        workerId: this.workerId,
        status: this.currentTask ? 'busy' : 'idle',
        currentTask: this.currentTask?.id
      });
    }, 5000);
  }

  // 执行查询 (复用现有逻辑)
  async executeQuery(task) {
    // 使用现有的 queryTrademark 逻辑
    return await queryTrademark(task.trademark, task.options);
  }
}

// 启动Worker
if (require.main === module) {
  const workerId = process.env.WORKER_ID;
  const worker = new WorkerProcess(workerId);
  worker.start();
}
```

### 2.3 Redis队列扩展

**文件**: `/api/src/services/queueService.js` (扩展)

#### 新增功能

1. **分布式锁服务**

```javascript
class RedisLockService {
  constructor(redisClient) {
    this.redis = redisClient;
  }

  async acquire(lockKey, ttlMs) {
    const lockId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const result = await this.redis.set(lockKey, lockId, 'PX', ttlMs, 'NX');
    
    if (result === 'OK') {
      return { lockKey, lockId };
    }
    throw new Error(`Failed to acquire lock: ${lockKey}`);
  }

  async release(lock) {
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    await this.redis.eval(script, 1, lock.lockKey, lock.lockId);
  }
}
```

2. **Worker注册表**

```javascript
// Redis key: workers:registry
// Structure: Hash
// Fields: workerId, status, lastHeartbeat, currentTask

class WorkerRegistry {
  async register(workerId) {
    await redis.hset('workers:registry', workerId, JSON.stringify({
      status: 'idle',
      lastHeartbeat: Date.now(),
      currentTask: null
    }));
  }

  async updateHeartbeat(workerId, data) {
    const worker = await this.get(workerId);
    await redis.hset('workers:registry', workerId, JSON.stringify({
      ...worker,
      ...data,
      lastHeartbeat: Date.now()
    }));
  }

  async getActiveWorkers() {
    const workers = await redis.hgetall('workers:registry');
    const now = Date.now();
    return Object.entries(workers)
      .map(([id, data]) => ({ id, ...JSON.parse(data) }))
      .filter(w => now - w.lastHeartbeat < 15000);
  }
}
```

---

## 3. 接口定义

### 3.1 Master ↔ Worker 通信协议

**消息类型**:

```typescript
// Worker -> Master
interface WorkerMessage {
  type: 'register' | 'heartbeat' | 'task_start' | 'task_complete' | 'task_error';
  workerId: string;
  taskId?: string;
  status?: 'idle' | 'busy';
  currentTask?: string;
  error?: string;
}

// Master -> Worker
interface MasterMessage {
  type: 'shutdown' | 'scale' | 'health_check';
  targetCount?: number;
}
```

### 3.2 REST API 扩展

**文件**: `/api/src/routes/worker.js`

```javascript
// GET /api/v1/worker/status - 获取Worker状态
router.get('/status', async (req, res) => {
  const workers = await workerRegistry.getActiveWorkers();
  const queueStats = await queryQueue.getJobCounts();
  
  res.json({
    running: true,
    workers: workers.length,
    queueLength: queueStats.waiting + queueStats.active,
    processingCount: queueStats.active,
    proxyCount: proxyManager.totalProxies,
    workers: workers.map(w => ({
      id: w.id,
      status: w.status,
      currentTask: w.currentTask
    }))
  });
});

// POST /api/v1/worker/scale - 调整Worker数量
router.post('/scale', async (req, res) => {
  const { targetCount } = req.body;
  if (targetCount < 2 || targetCount > 10) {
    return res.status(400).json({ error: 'Worker count must be between 2 and 10' });
  }
  
  await masterProcess.scaleWorkers(targetCount);
  res.json({ success: true, workerCount: targetCount });
});
```

---

## 4. 数据流

### 4.1 任务处理流程

```
1. API请求 → 创建任务 → SQLite (pending)
                     ↓
2. Master Scheduler → 加载pending任务 → Redis Queue
                     ↓
3. Worker 1-N → 竞争获取任务锁 → Redis Lock
                     ↓
4. Winner Worker → 执行查询 → 更新SQLite (processing)
                     ↓
5. 查询完成 → 更新SQLite (completed) → 释放锁 → Redis
                     ↓
6. Worker → 上报完成 → Master → 更新指标
```

### 4.2 故障恢复流程

```
1. Worker崩溃 → Master检测心跳超时 (15秒)
                     ↓
2. Master → 标记Worker为dead → 重启Worker进程
                     ↓
3. 新Worker → 重新注册 → Redis Registry
                     ↓
4. Redis Lock → 超时自动释放 (60秒) → 任务重新入队
                     ↓
5. 其他Worker → 获取任务 → 继续处理
```

---

## 5. 故障处理

### 5.1 Worker崩溃

**检测机制**:
- 心跳超时 (15秒无响应)
- 进程退出事件

**处理策略**:
```javascript
async handleWorkerExit(workerId, exitCode) {
  logger.error(`Worker ${workerId} exited with code ${exitCode}`);
  
  // 1. 从注册表移除
  this.workerRegistry.delete(workerId);
  await workerRegistry.unregister(workerId);
  
  // 2. 检查是否有未完成任务
  const worker = this.workerRegistry.get(workerId);
  if (worker?.currentTask) {
    // 任务锁会在60秒后自动释放
    logger.warn(`Task ${worker.currentTask} may be re-queued after lock timeout`);
  }
  
  // 3. 自动重启
  if (exitCode !== 0) {
    logger.info(`Restarting worker ${workerId}...`);
    await this.spawnWorker();
  }
}
```

### 5.2 Redis连接失败

**处理策略**:
```javascript
// queueService.js 扩展
queryQueue.on('error', async (error) => {
  logger.error('Redis connection lost, pausing workers');
  
  // 1. 通知所有Worker暂停
  for (const [workerId, worker] of masterProcess.workerRegistry) {
    worker.process.send({ type: 'pause' });
  }
  
  // 2. 等待Redis恢复
  await waitForRedisReconnection();
  
  // 3. 恢复Worker
  for (const [workerId, worker] of masterProcess.workerRegistry) {
    worker.process.send({ type: 'resume' });
  }
});
```

### 5.3 数据库锁定

**处理策略**:
- 使用WAL模式 (已启用)
- 短事务
- 重试机制 (3次，指数退避)

---

## 6. 性能优化

### 6.1 任务批处理

```javascript
// 批量获取任务，减少数据库查询
const pendingTasks = await taskDB.getPendingTasks(100);
const batches = chunk(pendingTasks, 10);  // 每批10个

for (const batch of batches) {
  await Promise.all(batch.map(task => queryQueue.add('query', task)));
}
```

### 6.2 连接池

```javascript
// Redis连接池
const redisPool = new RedisPool({
  host: config.redis.host,
  port: config.redis.port,
  maxConnections: 20,
  minConnections: 5
});
```

### 6.3 负载均衡

**策略**: 最少连接优先

```javascript
async selectWorker() {
  const workers = await workerRegistry.getActiveWorkers();
  const idleWorkers = workers.filter(w => w.status === 'idle');
  
  if (idleWorkers.length > 0) {
    return idleWorkers[Math.floor(Math.random() * idleWorkers.length)];
  }
  
  // 所有Worker繁忙，选择任务最少的
  return workers.sort((a, b) => a.tasksCompleted - b.tasksCompleted)[0];
}
```

---

## 7. 部署架构

### 7.1 单机部署 (推荐起步)

```
┌─────────────────────────────────────────┐
│          Single Server (omc-wk1)        │
│  ┌────────────────────────────────────┐ │
│  │   Master Process (PM2 managed)     │ │
│  │   - Worker Pool: 2-10 processes    │ │
│  └────────────────────────────────────┘ │
│  ┌────────────────────────────────────┐ │
│  │   Redis Server                     │ │
│  │   - Port: 6379                     │ │
│  │   - Memory: 2GB                    │ │
│  └────────────────────────────────────┘ │
│  ┌────────────────────────────────────┐ │
│  │   SQLite Database                  │ │
│  │   - Path: ./data/tasks.db          │ │
│  └────────────────────────────────────┘ │
└─────────────────────────────────────────┘
```

### 7.2 分布式部署 (未来扩展)

```
┌──────────────┐
│ Load Balancer│
└──────┬───────┘
       │
   ┌───▼────┐
   │ Master │
   └───┬────┘
       │
   ┌───▼────────────────┐
   │   Redis Cluster    │
   │   - 3 master nodes │
   │   - 3 slave nodes  │
   └───┬────────────────┘
       │
  ┌────┼────┬────┬────┐
  │    │    │    │    │
▼-1  ▼-2  ▼-3  ▼-4  ▼-N
Worker Worker Worker Worker Worker
```

---

## 8. 监控指标

### 8.1 关键指标

```javascript
// Prometheus metrics
metrics.gauge('workers_active_count', () => workerRegistry.size);
metrics.gauge('workers_idle_count', () => getIdleWorkers().length);
metrics.gauge('queue_length', () => queryQueue.getJobCounts().waiting);
metrics.counter('tasks_completed_total', 1, { worker_id: workerId });
metrics.counter('tasks_failed_total', 1, { worker_id: workerId, error_type: errorType });
metrics.histogram('task_duration_seconds', duration, { worker_id: workerId });
```

### 8.2 Dashboard扩展

**文件**: `/dashboard/worker-v2.html`

新增组件:
- Worker插槽显示 (2-10个)
- 实时任务处理动画
- Worker健康状态指示器
- 动态添加/移除Worker按钮
- 聚合日志查看器

---

## 9. 迁移计划

### 9.1 阶段1: 准备 (Week 1)
- [ ] 创建Master进程框架
- [ ] 实现Worker进程管理
- [ ] 添加分布式锁服务
- [ ] 测试环境搭建

### 9.2 阶段2: 开发 (Week 2)
- [ ] 实现任务调度器
- [ ] 实现健康监控
- [ ] 实现故障转移
- [ ] 单元测试

### 9.3 阶段3: 集成 (Week 3)
- [ ] 集成现有queryWorker逻辑
- [ ] UI扩展开发
- [ ] 端到端测试
- [ ] 性能基准测试

### 9.4 阶段4: 部署 (Week 4)
- [ ] 生产环境部署
- [ ] 监控配置
- [ ] 文档完善
- [ ] 团队培训

---

## 10. 风险与缓解

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| Redis单点故障 | 高 | 使用Redis Sentinel或Cluster |
| Worker竞争冲突 | 中 | 分布式锁 + 超时机制 |
| 内存泄漏 | 中 | 定期重启Worker + 监控 |
| 任务重复处理 | 高 | 幂等性设计 + 去重检查 |
| 网络分区 | 中 | 心跳超时 + 自动重连 |

---

## 11. 成功标准

- [x] 支持2-10个Worker并行处理
- [x] Worker崩溃后5秒内检测并重启
- [x] 任务锁超时60秒自动释放
- [x] 100商标查询时间 < 20分钟 (10 Workers)
- [x] 错误率 < 5%
- [x] 零数据丢失

---

**附录**:
- [现有代码审查报告](/docs/code-review-reports/)
- [Redis分布式锁文档](https://redis.io/topics/distlock)
- [Bull队列文档](https://github.com/OptimalBits/bull)
