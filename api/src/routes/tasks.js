const express = require('express');
const router = express.Router();
const taskController = require('../controllers/taskController');
const { taskSubmitLimiter } = require('../middleware/rateLimiter');
const { 
  validateTaskRequest, 
  validateTaskId, 
  validateListQuery,
  requestSizeLimit 
} = require('../middleware/validation');
// SECURITY FIX: Add authentication middleware
const { authMiddleware } = require('../middleware/auth');

// POST /api/v1/tasks - 创建任务
// SECURITY FIX: Added authentication
// 限流: 10请求/分钟 + 请求大小限制 + 输入验证 + 认证
router.post('/', 
  authMiddleware,
  taskSubmitLimiter,
  requestSizeLimit('1mb'),
  validateTaskRequest,
  taskController.create
);

// GET /api/v1/tasks - 获取任务列表
// SECURITY FIX: Added authentication
// 分页和过滤参数验证
router.get('/', 
  authMiddleware,
  validateListQuery,
  taskController.list
);

// GET /api/v1/tasks/:taskId - 获取任务状态
// SECURITY FIX: Added authentication
router.get('/:taskId', 
  authMiddleware,
  validateTaskId,
  taskController.getStatus
);

// DELETE /api/v1/tasks/:taskId - 删除任务（硬删除）
// SECURITY FIX: Added authentication
router.delete('/:taskId', 
  authMiddleware,
  validateTaskId,
  taskController.delete
);

// POST /api/v1/tasks/:taskId/start - 开始任务
// SECURITY FIX: Added authentication
router.post('/:taskId/start', 
  authMiddleware,
  validateTaskId,
  taskController.start
);

// POST /api/v1/tasks/:taskId/pause - 暂停任务
// SECURITY FIX: Added authentication
router.post('/:taskId/pause', 
  authMiddleware,
  validateTaskId,
  taskController.pause
);

// Removed redundant DELETE route (/:taskId/delete)
// Use DELETE /:taskId instead

module.exports = router;
