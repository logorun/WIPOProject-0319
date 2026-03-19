/**
 * Adaptive Load Balancer for WIPO Multi-Worker System
 * 
 * Implements the Adaptive Hybrid Algorithm for optimal task distribution
 * 
 * Algorithm: Adaptive Hybrid (Health + Load + Performance)
 * Expected Performance: 10x throughput improvement
 * 
 * @author Ming2 (Web Scraping Specialist)
 * @date 2026-03-19
 */

const EventEmitter = require('events');

/**
 * Health Monitor - Tracks worker health based on success rate and response time
 */
class HealthMonitor {
  constructor(options = {}) {
    this.checkInterval = options.checkInterval || 10000; // 10 seconds
    this.historyWindow = options.historyWindow || 100; // Last 100 requests
    this.healthThreshold = options.healthThreshold || 0.7; // Minimum health score
  }

  /**
   * Calculate health score for a worker
   * Health = Success Rate × Speed Factor
   */
  calculateHealth(worker) {
    if (!worker.requestHistory || worker.requestHistory.length === 0) {
      return 1.0; // New worker, assume healthy
    }

    const recentRequests = worker.requestHistory.slice(-this.historyWindow);
    
    // Success rate
    const successCount = recentRequests.filter(r => r.success).length;
    const successRate = successCount / recentRequests.length;

    // Average response time
    const avgResponseTime = recentRequests.reduce((sum, r) => sum + (r.duration || 0), 0) / recentRequests.length;
    
    // Speed factor (baseline: 50 seconds per trademark)
    const speedFactor = this.getSpeedFactor(avgResponseTime);

    // Combined health score
    const health = successRate * speedFactor;

    return Math.max(0, Math.min(1, health));
  }

  /**
   * Get speed factor based on average response time
   */
  getSpeedFactor(avgTime) {
    if (avgTime < 30000) return 1.2;  // Fast (< 30s)
    if (avgTime < 50000) return 1.0;  // Normal (< 50s)
    if (avgTime < 80000) return 0.8;  // Slow (< 80s)
    return 0.5;                        // Very slow (>= 80s)
  }

  /**
   * Check if worker is healthy enough to receive tasks
   */
  isHealthy(worker) {
    return this.calculateHealth(worker) >= this.healthThreshold;
  }
}

/**
 * Load Evaluator - Tracks worker load and capacity
 */
class LoadEvaluator {
  constructor(options = {}) {
    this.performanceLevels = {
      'high': 5,    // High-performance worker
      'medium': 3,  // Medium-performance worker
      'low': 2      // Low-performance worker
    };
  }

  /**
   * Get maximum concurrent tasks for a worker
   */
  getMaxCapacity(worker) {
    return this.performanceLevels[worker.performanceLevel] || 3;
  }

  /**
   * Get current active task count
   */
  getCurrentLoad(worker) {
    return (worker.activeTasks && worker.activeTasks.length) || 0;
  }

  /**
   * Get load percentage (0-1)
   */
  getLoadPercentage(worker) {
    const maxCapacity = this.getMaxCapacity(worker);
    const currentLoad = this.getCurrentLoad(worker);
    return currentLoad / maxCapacity;
  }

  /**
   * Check if worker has available capacity
   */
  hasCapacity(worker) {
    return this.getCurrentLoad(worker) < this.getMaxCapacity(worker);
  }
}

/**
 * Adaptive Worker Selector - Selects optimal worker for task assignment
 */
class AdaptiveWorkerSelector {
  constructor(workers = [], options = {}) {
    this.workers = workers;
    this.healthMonitor = new HealthMonitor(options.healthMonitor || {});
    this.loadEvaluator = new LoadEvaluator(options.loadEvaluator || {});
  }

  /**
   * Update worker list
   */
  updateWorkers(workers) {
    this.workers = workers;
  }

  /**
   * Select the best worker for a task
   * Algorithm: Adaptive Hybrid (Health + Load + Performance)
   */
  selectWorker(task) {
    // Step 1: Filter healthy workers
    const healthyWorkers = this.workers.filter(w => 
      this.healthMonitor.isHealthy(w)
    );

    if (healthyWorkers.length === 0) {
      throw new Error('No healthy workers available');
    }

    // Step 2: Filter workers with available capacity
    const availableWorkers = healthyWorkers.filter(w => 
      this.loadEvaluator.hasCapacity(w)
    );

    if (availableWorkers.length === 0) {
      // All workers at capacity, select least loaded
      return this.selectLeastLoaded(healthyWorkers);
    }

    // Step 3: Calculate comprehensive score for each worker
    const scoredWorkers = availableWorkers.map(w => ({
      worker: w,
      score: this.calculateScore(w)
    }));

    // Step 4: Select worker with highest score
    const best = scoredWorkers.reduce((max, current) => 
      current.score > max.score ? current : max
    );

    return best.worker;
  }

  /**
   * Calculate comprehensive score for a worker
   * Score = Health × (1 - Load%) × Performance Bonus
   */
  calculateScore(worker) {
    const health = this.healthMonitor.calculateHealth(worker);
    const loadPercent = this.loadEvaluator.getLoadPercentage(worker);
    const performanceBonus = this.getPerformanceBonus(worker);

    // Comprehensive score
    const score = health * (1 - loadPercent) * performanceBonus;

    return score;
  }

  /**
   * Get performance bonus multiplier
   */
  getPerformanceBonus(worker) {
    const bonuses = {
      'high': 1.2,
      'medium': 1.0,
      'low': 0.8
    };
    return bonuses[worker.performanceLevel] || 1.0;
  }

  /**
   * Select worker with least load (fallback strategy)
   */
  selectLeastLoaded(workers) {
    return workers.reduce((min, w) => {
      const minLoad = this.loadEvaluator.getCurrentLoad(min);
      const currentLoad = this.loadEvaluator.getCurrentLoad(w);
      return currentLoad < minLoad ? w : min;
    });
  }
}

/**
 * Adaptive Load Balancer - Main load balancer class
 * 
 * Integrates with taskDispatcher via event-driven architecture
 */
class AdaptiveLoadBalancer extends EventEmitter {
  constructor(taskDispatcher, options = {}) {
    super();
    
    this.taskDispatcher = taskDispatcher;
    this.selector = new AdaptiveWorkerSelector([], options);
    
    // Configuration
    this.retryAttempts = options.retryAttempts || 3;
    this.retryDelay = options.retryDelay || 5000; // 5 seconds
    
    // Bind event handlers
    this.setupEventHandlers();
    
    // Start worker update loop
    this.startWorkerUpdates(options.updateInterval || 5000);
  }

  /**
   * Setup event handlers for task lifecycle
   */
  setupEventHandlers() {
    // Listen for new tasks
    this.taskDispatcher.on('task:created', async (task) => {
      await this.handleNewTask(task);
    });

    // Listen for task completion
    this.taskDispatcher.on('task:completed', (data) => {
      this.handleTaskCompleted(data);
    });

    // Listen for task failures
    this.taskDispatcher.on('task:failed', (data) => {
      this.handleTaskFailed(data);
    });
  }

  /**
   * Start periodic worker updates
   */
  startWorkerUpdates(interval) {
    this.updateTimer = setInterval(async () => {
      await this.updateWorkers();
    }, interval);
  }

  /**
   * Update worker list from taskDispatcher
   */
  async updateWorkers() {
    try {
      const workers = await this.taskDispatcher.getAllWorkers();
      this.selector.updateWorkers(workers);
      this.emit('workers:updated', { count: workers.length });
    } catch (error) {
      console.error('[LoadBalancer] Failed to update workers:', error.message);
    }
  }

  /**
   * Handle new task - select worker and assign
   */
  async handleNewTask(task) {
    try {
      // Select best worker
      const worker = this.selector.selectWorker(task);
      
      // Assign task to worker
      await this.taskDispatcher.assignTaskToWorker(worker.id, task);
      
      // Emit assignment event
      this.emit('task:assigned', {
        taskId: task.id,
        workerId: worker.id,
        workerHealth: this.selector.healthMonitor.calculateHealth(worker),
        workerLoad: this.selector.loadEvaluator.getCurrentLoad(worker)
      });
      
      console.log(`[LoadBalancer] Task ${task.id} assigned to worker ${worker.id}`);
    } catch (error) {
      console.error('[LoadBalancer] Failed to assign task:', error.message);
      
      // Retry logic
      if (task.retryCount < this.retryAttempts) {
        setTimeout(() => {
          this.handleNewTask({ ...task, retryCount: (task.retryCount || 0) + 1 });
        }, this.retryDelay);
      } else {
        this.emit('task:assignment_failed', { taskId: task.id, error: error.message });
      }
    }
  }

  /**
   * Handle task completion - update worker performance metrics
   */
  handleTaskCompleted(data) {
    const { taskId, workerId, result } = data;
    
    // Update worker metrics
    // This will be handled by taskDispatcher, but we can add custom logic here
    
    this.emit('worker:performance_updated', {
      workerId,
      taskId,
      success: true,
      duration: result.duration
    });
  }

  /**
   * Handle task failure - update worker health
   */
  handleTaskFailed(data) {
    const { taskId, workerId, error } = data;
    
    // Update worker health score
    // This will be handled by taskDispatcher, but we can add custom logic here
    
    this.emit('worker:health_updated', {
      workerId,
      taskId,
      success: false,
      error
    });
  }

  /**
   * Get current load balancer statistics
   */
  getStats() {
    return {
      totalWorkers: this.selector.workers.length,
      healthyWorkers: this.selector.workers.filter(w => 
        this.selector.healthMonitor.isHealthy(w)
      ).length,
      availableWorkers: this.selector.workers.filter(w => 
        this.selector.loadEvaluator.hasCapacity(w)
      ).length,
      workers: this.selector.workers.map(w => ({
        id: w.id,
        health: this.selector.healthMonitor.calculateHealth(w),
        load: this.selector.loadEvaluator.getCurrentLoad(w),
        capacity: this.selector.loadEvaluator.getMaxCapacity(w),
        loadPercent: this.selector.loadEvaluator.getLoadPercentage(w),
        score: this.selector.calculateScore(w)
      }))
    };
  }

  /**
   * Stop the load balancer
   */
  stop() {
    if (this.updateTimer) {
      clearInterval(this.updateTimer);
    }
    this.removeAllListeners();
  }
}

module.exports = {
  HealthMonitor,
  LoadEvaluator,
  AdaptiveWorkerSelector,
  AdaptiveLoadBalancer
};
