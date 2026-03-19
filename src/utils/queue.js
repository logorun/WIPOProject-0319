/**
 * Redis Queue Module for WIPO Crawler
 * 
 * Provides job queue functionality using Redis
 * - Producer: API service adds query jobs to queue
 * - Consumer: Worker processes fetch and execute jobs
 * - Job states: pending -> processing -> completed/failed
 * - Retry logic with exponential backoff
 */

const Redis = require('ioredis');
const { EventEmitter } = require('events');

class WIPOQueue extends EventEmitter {
  constructor(options = {}) {
    super();
    
    this.redis = new Redis({
      host: options.redisHost || process.env.REDIS_HOST || 'localhost',
      port: options.redisPort || process.env.REDIS_PORT || 6379,
      retryStrategy: (times) => {
        const delay = Math.min(times * 50, 2000);
        return delay;
      },
      maxRetriesPerRequest: 3
    });
    
    this.queueName = options.queueName || 'wipo:trademark:queue';
    this.processingQueue = `${this.queueName}:processing`;
    this.deadLetterQueue = `${this.queueName}:dead`;
    this.maxRetries = options.maxRetries || 3;
    this.processingTimeout = options.processingTimeout || 300000; // 5 minutes
    
    this.isProcessing = false;
    this.processor = null;
  }
  
  /**
   * Add a job to the queue
   * @param {Object} job - Job data
   * @param {Object} options - Job options
   * @returns {Promise<string>} Job ID
   */
  async add(job, options = {}) {
    const jobId = options.id || `job:${Date.now()}:${Math.random().toString(36).substr(2, 9)}`;
    const jobData = {
      id: jobId,
      data: job,
      status: 'pending',
      attempts: 0,
      maxRetries: options.maxRetries || this.maxRetries,
      createdAt: Date.now(),
      priority: options.priority || 0
    };
    
    // Store job data
    await this.redis.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
    
    // Add to queue with priority (higher priority = processed first)
    const score = Date.now() - (jobData.priority * 1000000);
    await this.redis.zadd(this.queueName, score, jobId);
    
    this.emit('job:added', jobId, jobData);
    return jobId;
  }
  
  /**
   * Add multiple jobs as a batch
   * @param {Array<Object>} jobs - Array of job data
   * @param {Object} options - Batch options
   * @returns {Promise<Array<string>>} Job IDs
   */
  async addBatch(jobs, options = {}) {
    const batchId = `batch:${Date.now()}`;
    const jobIds = [];
    
    const pipeline = this.redis.pipeline();
    
    for (const job of jobs) {
      const jobId = `job:${Date.now()}:${Math.random().toString(36).substr(2, 9)}`;
      const jobData = {
        id: jobId,
        batchId,
        data: job,
        status: 'pending',
        attempts: 0,
        maxRetries: options.maxRetries || this.maxRetries,
        createdAt: Date.now(),
        priority: options.priority || 0
      };
      
      pipeline.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
      const score = Date.now() - (jobData.priority * 1000000);
      pipeline.zadd(this.queueName, score, jobId);
      jobIds.push(jobId);
    }
    
    await pipeline.exec();
    
    // Store batch metadata
    await this.redis.hset(`${this.queueName}:batches`, batchId, JSON.stringify({
      id: batchId,
      total: jobs.length,
      completed: 0,
      failed: 0,
      createdAt: Date.now()
    }));
    
    this.emit('batch:added', batchId, jobIds);
    return { batchId, jobIds };
  }
  
  /**
   * Get next job from queue
   * @returns {Promise<Object|null>} Job data or null if empty
   */
  async getNext() {
    // Get highest priority job (lowest score)
    const result = await this.redis.zpopmin(this.queueName);
    
    if (!result || result.length === 0) {
      return null;
    }
    
    const [jobId] = result;
    const jobDataRaw = await this.redis.hget(`${this.queueName}:jobs`, jobId);
    
    if (!jobDataRaw) {
      return null;
    }
    
    const jobData = JSON.parse(jobDataRaw);
    jobData.status = 'processing';
    jobData.startedAt = Date.now();
    jobData.attempts++;
    
    // Move to processing queue with timeout
    await this.redis.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
    await this.redis.zadd(this.processingQueue, Date.now() + this.processingTimeout, jobId);
    
    this.emit('job:started', jobId, jobData);
    return jobData;
  }
  
  /**
   * Mark job as completed
   * @param {string} jobId - Job ID
   * @param {Object} result - Job result
   */
  async complete(jobId, result) {
    const jobDataRaw = await this.redis.hget(`${this.queueName}:jobs`, jobId);
    
    if (!jobDataRaw) {
      return;
    }
    
    const jobData = JSON.parse(jobDataRaw);
    jobData.status = 'completed';
    jobData.result = result;
    jobData.completedAt = Date.now();
    jobData.duration = jobData.completedAt - jobData.startedAt;
    
    await this.redis.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
    await this.redis.zrem(this.processingQueue, jobId);
    
    // Update batch progress if part of batch
    if (jobData.batchId) {
      await this._incrementBatchCounter(jobData.batchId, 'completed');
    }
    
    this.emit('job:completed', jobId, jobData);
  }
  
  /**
   * Mark job as failed
   * @param {string} jobId - Job ID
   * @param {Error} error - Error object
   */
  async fail(jobId, error) {
    const jobDataRaw = await this.redis.hget(`${this.queueName}:jobs`, jobId);
    
    if (!jobDataRaw) {
      return;
    }
    
    const jobData = JSON.parse(jobDataRaw);
    
    // Check if should retry
    if (jobData.attempts < jobData.maxRetries) {
      jobData.status = 'pending';
      jobData.lastError = error.message;
      
      // Exponential backoff for retry
      const backoffMs = Math.pow(2, jobData.attempts) * 1000;
      const retryScore = Date.now() + backoffMs;
      
      await this.redis.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
      await this.redis.zadd(this.queueName, retryScore, jobId);
      await this.redis.zrem(this.processingQueue, jobId);
      
      this.emit('job:retry', jobId, jobData, backoffMs);
    } else {
      // Max retries exceeded, move to dead letter queue
      jobData.status = 'failed';
      jobData.error = error.message;
      jobData.failedAt = Date.now();
      
      await this.redis.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
      await this.redis.zadd(this.deadLetterQueue, Date.now(), jobId);
      await this.redis.zrem(this.processingQueue, jobId);
      
      // Update batch progress
      if (jobData.batchId) {
        await this._incrementBatchCounter(jobData.batchId, 'failed');
      }
      
      this.emit('job:failed', jobId, jobData);
    }
  }
  
  /**
   * Start processing jobs
   * @param {Function} processor - Async function to process jobs
   * @param {Object} options - Processing options
   */
  async process(processor, options = {}) {
    if (this.isProcessing) {
      throw new Error('Already processing jobs');
    }
    
    this.processor = processor;
    this.isProcessing = true;
    this.concurrency = options.concurrency || 1;
    
    this.emit('processor:started', { concurrency: this.concurrency });
    
    // Start workers
    this.workers = [];
    for (let i = 0; i < this.concurrency; i++) {
      this.workers.push(this._runWorker(i));
    }
    
    // Start heartbeat for stalled jobs
    this.heartbeatInterval = setInterval(() => this._checkStalledJobs(), 30000);
    
    await Promise.all(this.workers);
  }
  
  /**
   * Stop processing
   */
  async stop() {
    this.isProcessing = false;
    
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    
    this.emit('processor:stopped');
  }
  
  /**
   * Get queue stats
   * @returns {Promise<Object>} Queue statistics
   */
  async getStats() {
    const [pending, processing, dead] = await Promise.all([
      this.redis.zcard(this.queueName),
      this.redis.zcard(this.processingQueue),
      this.redis.zcard(this.deadLetterQueue)
    ]);
    
    return {
      pending,
      processing,
      dead,
      total: pending + processing + dead
    };
  }
  
  /**
   * Get job details
   * @param {string} jobId - Job ID
   * @returns {Promise<Object|null>} Job data
   */
  async getJob(jobId) {
    const jobDataRaw = await this.redis.hget(`${this.queueName}:jobs`, jobId);
    return jobDataRaw ? JSON.parse(jobDataRaw) : null;
  }
  
  /**
   * Get batch progress
   * @param {string} batchId - Batch ID
   * @returns {Promise<Object|null>} Batch data
   */
  async getBatch(batchId) {
    const batchDataRaw = await this.redis.hget(`${this.queueName}:batches`, batchId);
    return batchDataRaw ? JSON.parse(batchDataRaw) : null;
  }
  
  /**
   * Retry a failed job
   * @param {string} jobId - Job ID from dead letter queue
   */
  async retryJob(jobId) {
    const jobDataRaw = await this.redis.hget(`${this.queueName}:jobs`, jobId);
    
    if (!jobDataRaw) {
      throw new Error(`Job ${jobId} not found`);
    }
    
    const jobData = JSON.parse(jobDataRaw);
    jobData.status = 'pending';
    jobData.attempts = 0;
    delete jobData.error;
    delete jobData.failedAt;
    
    await this.redis.hset(`${this.queueName}:jobs`, jobId, JSON.stringify(jobData));
    await this.redis.zadd(this.queueName, Date.now(), jobId);
    await this.redis.zrem(this.deadLetterQueue, jobId);
    
    this.emit('job:retry:manual', jobId);
  }
  
  // Private methods
  
  async _runWorker(workerId) {
    while (this.isProcessing) {
      try {
        const job = await this.getNext();
        
        if (!job) {
          // No jobs, wait a bit
          await this._sleep(1000);
          continue;
        }
        
        this.emit('worker:started', workerId, job.id);
        
        try {
          const result = await this.processor(job.data, job);
          await this.complete(job.id, result);
        } catch (error) {
          await this.fail(job.id, error);
        }
        
        this.emit('worker:completed', workerId, job.id);
        
      } catch (error) {
        this.emit('worker:error', workerId, error);
        await this._sleep(1000);
      }
    }
  }
  
  async _checkStalledJobs() {
    const now = Date.now();
    const stalledJobs = await this.redis.zrangebyscore(this.processingQueue, 0, now);
    
    for (const jobId of stalledJobs) {
      const jobDataRaw = await this.redis.hget(`${this.queueName}:jobs`, jobId);
      
      if (jobDataRaw) {
        const jobData = JSON.parse(jobDataRaw);
        this.emit('job:stalled', jobId, jobData);
        await this.fail(jobId, new Error('Job timed out'));
      }
    }
  }
  
  async _incrementBatchCounter(batchId, field) {
    const batchKey = `${this.queueName}:batches`;
    const batchDataRaw = await this.redis.hget(batchKey, batchId);
    
    if (batchDataRaw) {
      const batchData = JSON.parse(batchDataRaw);
      batchData[field] = (batchData[field] || 0) + 1;
      await this.redis.hset(batchKey, batchId, JSON.stringify(batchData));
      
      // Emit progress event
      this.emit('batch:progress', batchId, batchData);
      
      // Check if batch is complete
      if (batchData.completed + batchData.failed >= batchData.total) {
        batchData.status = 'completed';
        batchData.completedAt = Date.now();
        await this.redis.hset(batchKey, batchId, JSON.stringify(batchData));
        this.emit('batch:completed', batchId, batchData);
      }
    }
  }
  
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  
  async close() {
    await this.stop();
    await this.redis.quit();
  }
}

module.exports = { WIPOQueue };
