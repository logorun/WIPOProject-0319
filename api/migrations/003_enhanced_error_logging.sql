-- Migration: Enhanced error logging and categorization
-- 003_enhanced_error_logging.sql

-- Add error categorization fields to tasks table
ALTER TABLE tasks ADD COLUMN error_type TEXT;
ALTER TABLE tasks ADD COLUMN error_category TEXT;
ALTER TABLE tasks ADD COLUMN error_details TEXT;
ALTER TABLE tasks ADD COLUMN error_stack TEXT;
ALTER TABLE tasks ADD COLUMN error_timestamp DATETIME;
ALTER TABLE tasks ADD COLUMN proxy_used TEXT;
ALTER TABLE tasks ADD COLUMN retry_count INTEGER DEFAULT 0;

-- Create error logs table for detailed error tracking
CREATE TABLE IF NOT EXISTS error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT,
  trademark TEXT,
  error_type TEXT NOT NULL,
  error_category TEXT NOT NULL,
  error_message TEXT NOT NULL,
  error_details TEXT,
  error_stack TEXT,
  proxy_used TEXT,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
  retry_count INTEGER DEFAULT 0,
  is_resolved BOOLEAN DEFAULT FALSE,
  resolved_at DATETIME,
  resolution_notes TEXT,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

-- Create error statistics table for aggregated metrics
CREATE TABLE IF NOT EXISTS error_statistics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date DATE NOT NULL,
  error_category TEXT NOT NULL,
  error_type TEXT NOT NULL,
  count INTEGER DEFAULT 0,
  last_occurrence DATETIME,
  UNIQUE(date, error_category, error_type)
);

-- Indexes for error queries
CREATE INDEX IF NOT EXISTS idx_error_logs_task ON error_logs(task_id);
CREATE INDEX IF NOT EXISTS idx_error_logs_type ON error_logs(error_type);
CREATE INDEX IF NOT EXISTS idx_error_logs_category ON error_logs(error_category);
CREATE INDEX IF NOT EXISTS idx_error_logs_timestamp ON error_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_error_logs_trademark ON error_logs(trademark);
CREATE INDEX IF NOT EXISTS idx_tasks_error_type ON tasks(error_type);
CREATE INDEX IF NOT EXISTS idx_tasks_error_category ON tasks(error_category);
CREATE INDEX IF NOT EXISTS idx_error_stats_date ON error_statistics(date);
CREATE INDEX IF NOT EXISTS idx_error_stats_category ON error_statistics(error_category);

-- Insert error categories reference data
CREATE TABLE IF NOT EXISTS error_categories (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  is_retryable BOOLEAN DEFAULT TRUE,
  severity TEXT DEFAULT 'warning' -- critical, error, warning, info
);

-- Pre-populate error categories
INSERT OR IGNORE INTO error_categories (code, name, description, is_retryable, severity) VALUES
('PROXY_ERROR', '代理连接失败', '代理服务器连接失败或代理IP被封禁', TRUE, 'error'),
('TIMEOUT_ERROR', '访问超时', '网站访问或执行超时', TRUE, 'warning'),
('CAPTCHA_ERROR', '验证码挑战', '遇到验证码或反爬虫验证', TRUE, 'warning'),
('PARSER_ERROR', '解析失败', '页面结构变化导致解析失败', FALSE, 'error'),
('WIPO_ERROR', 'WIPO错误', 'WIPO网站返回错误页面', TRUE, 'error'),
('BROWSER_ERROR', '浏览器错误', 'agent-browser执行错误', TRUE, 'error'),
('NETWORK_ERROR', '网络错误', '网络连接错误(DNS/连接被拒绝等)', TRUE, 'error'),
('VALIDATION_ERROR', '验证错误', '输入数据验证失败', FALSE, 'error'),
('CIRCUIT_BREAKER_ERROR', '熔断器开启', '熔断器开启导致服务不可用', TRUE, 'error'),
('UNKNOWN_ERROR', '未知错误', '未分类的错误', TRUE, 'warning');
