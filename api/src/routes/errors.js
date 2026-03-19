/**
 * 错误统计API路由
 * 提供Dashboard错误统计和详情查询
 */

const express = require('express');
const router = express.Router();
const { ErrorLogger } = require('../utils/enhancedErrorHandler');
const { taskDB } = require('../models/database');
const logger = require('../utils/logger');
// SECURITY FIX: Add authentication middleware
const { authMiddleware } = require('../middleware/auth');

// 初始化错误日志记录器
const errorLogger = new ErrorLogger(taskDB.db);

/**
 * 获取错误统计摘要
 * GET /api/v1/errors/summary
 * SECURITY FIX: Added authentication
 */
router.get('/summary', authMiddleware, async (req, res) => {
  try {
    // SECURITY FIX: Validate days parameter range
    const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 1));
    const summary = errorLogger.getErrorSummary({ days });
    
    res.json({
      success: true,
      data: summary
    });
  } catch (error) {
    logger.error('Failed to get error summary', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to get error summary'
    });
  }
});

/**
 * 获取错误分类统计
 * GET /api/v1/errors/statistics
 * SECURITY FIX: Added authentication
 */
router.get('/statistics', authMiddleware, async (req, res) => {
  try {
    // SECURITY FIX: Validate days parameter range
    const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 7));
    const stats = errorLogger.getErrorStatistics({ days });
    
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    logger.error('Failed to get error statistics', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to get error statistics'
    });
  }
});

/**
 * 获取任务错误详情
 * GET /api/v1/errors/task/:taskId
 * SECURITY FIX: Added authentication
 */
router.get('/task/:taskId', authMiddleware, async (req, res) => {
  try {
    const { taskId } = req.params;
    const errors = errorLogger.getTaskErrors(taskId);
    
    res.json({
      success: true,
      data: errors
    });
  } catch (error) {
    logger.error('Failed to get task errors', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to get task errors'
    });
  }
});

/**
 * 获取错误分类列表
 * GET /api/v1/errors/categories
 * SECURITY FIX: Added authentication
 */
router.get('/categories', authMiddleware, async (req, res) => {
  try {
    const stmt = taskDB.db.prepare('SELECT * FROM error_categories ORDER BY code');
    const categories = stmt.all();
    
    res.json({
      success: true,
      data: categories
    });
  } catch (error) {
    logger.error('Failed to get error categories', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to get error categories'
    });
  }
});

/**
 * 获取最近错误列表
 * GET /api/v1/errors/recent
 * SECURITY FIX: Added authentication and limit validation
 */
router.get('/recent', authMiddleware, async (req, res) => {
  try {
    // SECURITY FIX: Validate limit parameter
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 50));
    const category = req.query.category;
    
    let query = `
      SELECT 
        id,
        task_id,
        trademark,
        error_category,
        error_type,
        error_message,
        proxy_used,
        timestamp,
        retry_count
      FROM error_logs
      WHERE 1=1
    `;
    const params = [];
    
    if (category) {
      query += ' AND error_category = ?';
      params.push(category);
    }
    
    query += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);
    
    const stmt = taskDB.db.prepare(query);
    const errors = stmt.all(...params);
    
    res.json({
      success: true,
      data: errors
    });
  } catch (error) {
    logger.error('Failed to get recent errors', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to get recent errors'
    });
  }
});

/**
 * 获取代理错误统计
 * GET /api/v1/errors/proxy-stats
 */
router.get('/proxy-stats', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 1;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    const startDateStr = startDate.toISOString();
    
    const stmt = taskDB.db.prepare(`
      SELECT 
        proxy_used,
        COUNT(*) as error_count,
        COUNT(DISTINCT trademark) as affected_trademarks,
        GROUP_CONCAT(DISTINCT error_category) as error_categories
      FROM error_logs
      WHERE timestamp >= ? AND proxy_used IS NOT NULL
      GROUP BY proxy_used
      ORDER BY error_count DESC
      LIMIT 50
    `);
    
    const stats = stmt.all(startDateStr);
    
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    logger.error('Failed to get proxy stats', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to get proxy stats'
    });
  }
});

/**
 * 解决错误（标记为已解决）
 * POST /api/v1/errors/:id/resolve
 */
router.post('/:id/resolve', async (req, res) => {
  try {
    const { id } = req.params;
    const { notes } = req.body;
    
    const stmt = taskDB.db.prepare(`
      UPDATE error_logs
      SET is_resolved = TRUE,
          resolved_at = ?,
          resolution_notes = ?
      WHERE id = ?
    `);
    
    stmt.run(new Date().toISOString(), notes || '', id);
    
    res.json({
      success: true,
      message: 'Error marked as resolved'
    });
  } catch (error) {
    logger.error('Failed to resolve error', { error: error.message });
    res.status(500).json({
      success: false,
      error: 'Failed to resolve error'
    });
  }
});

module.exports = router;
