/**
 * 增强型错误分类和处理模块
 * 提供详细的错误分类、日志记录和统计功能
 */

const logger = require('./logger');

/**
 * 错误分类定义
 */
const ErrorCategories = {
  PROXY_ERROR: 'PROXY_ERROR',
  TIMEOUT_ERROR: 'TIMEOUT_ERROR',
  CAPTCHA_ERROR: 'CAPTCHA_ERROR',
  PARSER_ERROR: 'PARSER_ERROR',
  WIPO_ERROR: 'WIPO_ERROR',
  BROWSER_ERROR: 'BROWSER_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  CIRCUIT_BREAKER_ERROR: 'CIRCUIT_BREAKER_ERROR',
  UNKNOWN_ERROR: 'UNKNOWN_ERROR'
};

/**
 * 错误类型详细定义
 */
const ErrorTypes = {
  // 代理相关错误
  PROXY_CONNECTION_FAILED: 'PROXY_CONNECTION_FAILED',
  PROXY_TIMEOUT: 'PROXY_TIMEOUT',
  PROXY_BLOCKED: 'PROXY_BLOCKED',
  PROXY_AUTH_FAILED: 'PROXY_AUTH_FAILED',
  
  // 超时错误
  WEBSITE_TIMEOUT: 'WEBSITE_TIMEOUT',
  EXECUTION_TIMEOUT: 'EXECUTION_TIMEOUT',
  PAGE_LOAD_TIMEOUT: 'PAGE_LOAD_TIMEOUT',
  
  // 验证码/反爬虫
  CAPTCHA_DETECTED: 'CAPTCHA_DETECTED',
  ANTIBOT_CHALLENGE: 'ANTIBOT_CHALLENGE',
  RATE_LIMITED: 'RATE_LIMITED',
  ACCESS_DENIED: 'ACCESS_DENIED',
  
  // 解析错误
  PARSER_ELEMENT_NOT_FOUND: 'PARSER_ELEMENT_NOT_FOUND',
  PARSER_STRUCTURE_CHANGED: 'PARSER_STRUCTURE_CHANGED',
  PARSER_INVALID_FORMAT: 'PARSER_INVALID_FORMAT',
  
  // WIPO网站错误
  WIPO_ERROR_PAGE: 'WIPO_ERROR_PAGE',
  WIPO_MAINTENANCE: 'WIPO_MAINTENANCE',
  WIPO_NOT_FOUND: 'WIPO_NOT_FOUND',
  
  // 浏览器错误
  BROWSER_CRASH: 'BROWSER_CRASH',
  BROWSER_NOT_FOUND: 'BROWSER_NOT_FOUND',
  BROWSER_EXECUTION_ERROR: 'BROWSER_EXECUTION_ERROR',
  
  // 网络错误
  DNS_ERROR: 'DNS_ERROR',
  CONNECTION_REFUSED: 'CONNECTION_REFUSED',
  CONNECTION_RESET: 'CONNECTION_RESET',
  NETWORK_UNREACHABLE: 'NETWORK_UNREACHABLE',
  
  // 其他
  UNKNOWN_ERROR: 'UNKNOWN_ERROR'
};

/**
 * 错误严重程度
 */
const ErrorSeverity = {
  CRITICAL: 'critical',
  ERROR: 'error',
  WARNING: 'warning',
  INFO: 'info'
};

/**
 * 错误分类器 - 根据错误信息自动分类
 */
class ErrorClassifier {
  /**
   * 分析错误并返回详细分类信息
   */
  static classify(error, context = {}) {
    const errorMessage = error?.message || error?.toString() || 'Unknown error';
    const errorStack = error?.stack || '';
    
    // 默认错误信息
    let classification = {
      category: ErrorCategories.UNKNOWN_ERROR,
      type: ErrorTypes.UNKNOWN_ERROR,
      severity: ErrorSeverity.WARNING,
      isRetryable: true,
      message: errorMessage,
      details: {},
      suggestions: []
    };

    // 代理错误检测
    if (this.isProxyError(errorMessage, errorStack)) {
      classification = this.classifyProxyError(errorMessage, context);
    }
    // 超时错误检测
    else if (this.isTimeoutError(errorMessage, errorStack)) {
      classification = this.classifyTimeoutError(errorMessage, context);
    }
    // 验证码/反爬虫检测
    else if (this.isCaptchaError(errorMessage, errorStack, context)) {
      classification = this.classifyCaptchaError(errorMessage, context);
    }
    // 解析错误检测
    else if (this.isParserError(errorMessage, errorStack, context)) {
      classification = this.classifyParserError(errorMessage, context);
    }
    // WIPO错误检测
    else if (this.isWIPOError(errorMessage, errorStack, context)) {
      classification = this.classifyWIPOError(errorMessage, context);
    }
    // 浏览器错误检测
    else if (this.isBrowserError(errorMessage, errorStack)) {
      classification = this.classifyBrowserError(errorMessage, context);
    }
    // 网络错误检测
    else if (this.isNetworkError(errorMessage, errorStack, error)) {
      classification = this.classifyNetworkError(errorMessage, error, context);
    }

    // 添加上下文信息
    classification.context = {
      trademark: context.trademark,
      proxy: context.proxy,
      timestamp: new Date().toISOString(),
      ...context
    };

    return classification;
  }

  /**
   * 检测是否为代理错误
   */
  static isProxyError(message, stack) {
    const proxyPatterns = [
      /proxy.*(error|failed|timeout|refused)/i,
      /socks.*(error|failed)/i,
      /proxy.*connection/i,
      /tunneling.*socket/i,
      /proxy.*authentication/i,
      /unable.*proxy/i,
      /proxy.*blocked/i
    ];
    return proxyPatterns.some(pattern => pattern.test(message) || pattern.test(stack));
  }

  /**
   * 分类代理错误
   */
  static classifyProxyError(message, context) {
    const details = {
      proxy: context.proxy,
      proxyHost: context.proxyHost,
      proxyPort: context.proxyPort
    };

    if (/timeout|timed out/i.test(message)) {
      return {
        category: ErrorCategories.PROXY_ERROR,
        type: ErrorTypes.PROXY_TIMEOUT,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: '代理连接超时',
        details,
        suggestions: [
          '更换代理IP',
          '增加代理超时时间',
          '检查代理服务器状态'
        ]
      };
    }

    if (/blocked|banned|blacklist/i.test(message)) {
      return {
        category: ErrorCategories.PROXY_ERROR,
        type: ErrorTypes.PROXY_BLOCKED,
        severity: ErrorSeverity.ERROR,
        isRetryable: true,
        message: '代理IP被封禁',
        details,
        suggestions: [
          '更换代理IP',
          '降低请求频率',
          '使用更高质量的代理'
        ]
      };
    }

    if (/auth|authentication|password/i.test(message)) {
      return {
        category: ErrorCategories.PROXY_ERROR,
        type: ErrorTypes.PROXY_AUTH_FAILED,
        severity: ErrorSeverity.ERROR,
        isRetryable: false,
        message: '代理认证失败',
        details,
        suggestions: [
          '检查代理认证信息',
          '更新代理配置'
        ]
      };
    }

    return {
      category: ErrorCategories.PROXY_ERROR,
      type: ErrorTypes.PROXY_CONNECTION_FAILED,
      severity: ErrorSeverity.ERROR,
      isRetryable: true,
      message: '代理连接失败',
      details,
      suggestions: [
        '检查代理服务器状态',
        '更换代理IP',
        '检查网络连接'
      ]
    };
  }

  /**
   * 检测是否为超时错误
   */
  static isTimeoutError(message, stack) {
    const timeoutPatterns = [
      /timeout|timed out/i,
      /execution.*time/i,
      /page.*load.*time/i,
      /response.*time/i,
      /ETIMEDOUT/
    ];
    return timeoutPatterns.some(pattern => pattern.test(message) || pattern.test(stack));
  }

  /**
   * 分类超时错误
   */
  static classifyTimeoutError(message, context) {
    const details = {
      operation: context.operation,
      timeoutMs: context.timeoutMs,
      elapsedTime: context.elapsedTime
    };

    if (/page.*load|navigation/i.test(message)) {
      return {
        category: ErrorCategories.TIMEOUT_ERROR,
        type: ErrorTypes.PAGE_LOAD_TIMEOUT,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: '页面加载超时',
        details,
        suggestions: [
          '增加页面加载超时时间',
          '检查网站可用性',
          '更换代理IP'
        ]
      };
    }

    if (/execution|script|evaluate/i.test(message)) {
      return {
        category: ErrorCategories.TIMEOUT_ERROR,
        type: ErrorTypes.EXECUTION_TIMEOUT,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: '执行超时',
        details,
        suggestions: [
          '优化执行逻辑',
          '增加执行超时时间',
          '检查是否有无限循环'
        ]
      };
    }

    return {
      category: ErrorCategories.TIMEOUT_ERROR,
      type: ErrorTypes.WEBSITE_TIMEOUT,
      severity: ErrorSeverity.WARNING,
      isRetryable: true,
      message: '网站访问超时',
      details,
      suggestions: [
        '增加超时时间',
        '更换代理IP',
        '检查目标网站状态'
      ]
    };
  }

  /**
   * 检测是否为验证码/反爬虫错误
   */
  static isCaptchaError(message, stack, context) {
    const captchaPatterns = [
      /captcha|验证码/i,
      /antibot|anti-bot/i,
      /challenge|挑战/i,
      /rate.*limit/i,
      /access.*denied/i,
      /forbidden/i,
      /blocked/i,
      /cloudflare/i,
      /recaptcha/i
    ];
    
    // 检查消息和堆栈
    const textToCheck = `${message} ${stack}`;
    return captchaPatterns.some(pattern => pattern.test(textToCheck)) ||
           context?.pageContent?.includes('captcha') ||
           context?.pageContent?.includes('验证码');
  }

  /**
   * 分类验证码错误
   */
  static classifyCaptchaError(message, context) {
    const details = {
      pageUrl: context.pageUrl,
      pageTitle: context.pageTitle
    };

    if (/captcha|recaptcha|验证码/i.test(message)) {
      return {
        category: ErrorCategories.CAPTCHA_ERROR,
        type: ErrorTypes.CAPTCHA_DETECTED,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: '检测到验证码',
        details,
        suggestions: [
          '更换代理IP',
          '增加请求间隔',
          '使用验证码解决服务',
          '降低请求频率'
        ]
      };
    }

    if (/rate.*limit|429/i.test(message)) {
      return {
        category: ErrorCategories.CAPTCHA_ERROR,
        type: ErrorTypes.RATE_LIMITED,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: '请求频率受限',
        details,
        suggestions: [
          '降低请求频率',
          '增加请求间隔',
          '更换代理IP',
          '使用速率限制策略'
        ]
      };
    }

    return {
      category: ErrorCategories.CAPTCHA_ERROR,
      type: ErrorTypes.ANTIBOT_CHALLENGE,
      severity: ErrorSeverity.WARNING,
      isRetryable: true,
      message: '遇到反爬虫验证',
      details,
      suggestions: [
        '更换代理IP',
        '模拟真实用户行为',
        '增加随机延迟',
        '使用真实浏览器指纹'
      ]
    };
  }

  /**
   * 检测是否为解析错误
   */
  static isParserError(message, stack, context) {
    const parserPatterns = [
      /parse.*error|解析.*错误/i,
      /element.*not.*found/i,
      /selector.*not.*match/i,
      /cannot.*find/i,
      /structure.*changed/i,
      /invalid.*format/i,
      /unexpected.*token/i
    ];
    return parserPatterns.some(pattern => pattern.test(message) || pattern.test(stack)) ||
           context?.parseFailed === true;
  }

  /**
   * 分类解析错误
   */
  static classifyParserError(message, context) {
    const details = {
      selector: context.selector,
      pageUrl: context.pageUrl,
      expectedFormat: context.expectedFormat
    };

    if (/element.*not.*found|selector.*not.*match|cannot.*find/i.test(message)) {
      return {
        category: ErrorCategories.PARSER_ERROR,
        type: ErrorTypes.PARSER_ELEMENT_NOT_FOUND,
        severity: ErrorSeverity.ERROR,
        isRetryable: false,
        message: '页面元素未找到',
        details,
        suggestions: [
          '检查选择器是否正确',
          '页面结构可能已变化',
          '更新解析逻辑'
        ]
      };
    }

    if (/structure.*changed|parse.*error/i.test(message)) {
      return {
        category: ErrorCategories.PARSER_ERROR,
        type: ErrorTypes.PARSER_STRUCTURE_CHANGED,
        severity: ErrorSeverity.ERROR,
        isRetryable: false,
        message: '页面结构已变化',
        details,
        suggestions: [
          '更新解析逻辑',
          '重新分析页面结构',
          '调整选择器'
        ]
      };
    }

    return {
      category: ErrorCategories.PARSER_ERROR,
      type: ErrorTypes.PARSER_INVALID_FORMAT,
      severity: ErrorSeverity.ERROR,
      isRetryable: false,
      message: '数据格式无效',
      details,
      suggestions: [
        '检查返回数据格式',
        '更新解析器'
      ]
    };
  }

  /**
   * 检测是否为WIPO网站错误
   */
  static isWIPOError(message, stack, context) {
    const wipoPatterns = [
      /wipo/i,
      /madrid.*monitor/i,
      /branddb/i,
      /error.*page/i,
      /maintenance/i,
      /service.*unavailable/i
    ];
    return wipoPatterns.some(pattern => pattern.test(message) || pattern.test(stack)) ||
           context?.pageUrl?.includes('wipo.int');
  }

  /**
   * 分类WIPO错误
   */
  static classifyWIPOError(message, context) {
    const details = {
      pageUrl: context.pageUrl,
      httpStatus: context.httpStatus
    };

    if (/maintenance|维护/i.test(message)) {
      return {
        category: ErrorCategories.WIPO_ERROR,
        type: ErrorTypes.WIPO_MAINTENANCE,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: 'WIPO网站维护中',
        details,
        suggestions: [
          '等待维护完成',
          '稍后重试'
        ]
      };
    }

    if (/not.*found|404/i.test(message)) {
      return {
        category: ErrorCategories.WIPO_ERROR,
        type: ErrorTypes.WIPO_NOT_FOUND,
        severity: ErrorSeverity.INFO,
        isRetryable: false,
        message: 'WIPO页面未找到',
        details,
        suggestions: [
          '检查URL是否正确',
          '确认商标是否存在'
        ]
      };
    }

    return {
      category: ErrorCategories.WIPO_ERROR,
      type: ErrorTypes.WIPO_ERROR_PAGE,
      severity: ErrorSeverity.ERROR,
      isRetryable: true,
      message: 'WIPO网站返回错误',
      details,
      suggestions: [
        '稍后重试',
        '检查WIPO网站状态',
        '更换代理IP'
      ]
    };
  }

  /**
   * 检测是否为浏览器错误
   */
  static isBrowserError(message, stack) {
    const browserPatterns = [
      /browser.*crash/i,
      /agent-browser.*not.*found/i,
      /chrome.*not.*found/i,
      /browser.*execution/i,
      /puppeteer/i,
      /playwright/i
    ];
    return browserPatterns.some(pattern => pattern.test(message) || pattern.test(stack));
  }

  /**
   * 分类浏览器错误
   */
  static classifyBrowserError(message, context) {
    const details = {
      browserPath: context.browserPath,
      command: context.command
    };

    if (/crash|crashed/i.test(message)) {
      return {
        category: ErrorCategories.BROWSER_ERROR,
        type: ErrorTypes.BROWSER_CRASH,
        severity: ErrorSeverity.ERROR,
        isRetryable: true,
        message: '浏览器崩溃',
        details,
        suggestions: [
          '重启浏览器',
          '检查内存使用',
          '减少并发数'
        ]
      };
    }

    if (/not.*found|ENOENT/i.test(message)) {
      return {
        category: ErrorCategories.BROWSER_ERROR,
        type: ErrorTypes.BROWSER_NOT_FOUND,
        severity: ErrorSeverity.CRITICAL,
        isRetryable: false,
        message: '浏览器未找到',
        details,
        suggestions: [
          '安装agent-browser',
          '检查浏览器路径',
          '重新安装Chrome'
        ]
      };
    }

    return {
      category: ErrorCategories.BROWSER_ERROR,
      type: ErrorTypes.BROWSER_EXECUTION_ERROR,
      severity: ErrorSeverity.ERROR,
      isRetryable: true,
      message: '浏览器执行错误',
      details,
      suggestions: [
        '检查命令格式',
        '重启浏览器',
        '查看浏览器日志'
      ]
    };
  }

  /**
   * 检测是否为网络错误
   */
  static isNetworkError(message, stack, error) {
    const networkCodes = ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EPIPE', 'ENETUNREACH'];
    const networkPatterns = [
      /network.*error/i,
      /connection.*refused/i,
      /connection.*reset/i,
      /dns/i,
      /host.*not.*found/i,
      /unreachable/i
    ];
    
    return networkCodes.includes(error?.code) ||
           networkPatterns.some(pattern => pattern.test(message) || pattern.test(stack));
  }

  /**
   * 分类网络错误
   */
  static classifyNetworkError(message, error, context) {
    const details = {
      errorCode: error?.code,
      hostname: context.hostname,
      port: context.port
    };

    if (error?.code === 'ECONNREFUSED' || /connection.*refused/i.test(message)) {
      return {
        category: ErrorCategories.NETWORK_ERROR,
        type: ErrorTypes.CONNECTION_REFUSED,
        severity: ErrorSeverity.ERROR,
        isRetryable: true,
        message: '连接被拒绝',
        details,
        suggestions: [
          '检查目标服务器状态',
          '检查端口是否正确',
          '检查防火墙设置'
        ]
      };
    }

    if (error?.code === 'ENOTFOUND' || /dns|host.*not.*found/i.test(message)) {
      return {
        category: ErrorCategories.NETWORK_ERROR,
        type: ErrorTypes.DNS_ERROR,
        severity: ErrorSeverity.ERROR,
        isRetryable: true,
        message: 'DNS解析失败',
        details,
        suggestions: [
          '检查域名拼写',
          '检查DNS配置',
          '更换DNS服务器'
        ]
      };
    }

    if (error?.code === 'ECONNRESET' || /connection.*reset/i.test(message)) {
      return {
        category: ErrorCategories.NETWORK_ERROR,
        type: ErrorTypes.CONNECTION_RESET,
        severity: ErrorSeverity.WARNING,
        isRetryable: true,
        message: '连接被重置',
        details,
        suggestions: [
          '重试请求',
          '检查网络稳定性',
          '更换代理IP'
        ]
      };
    }

    return {
      category: ErrorCategories.NETWORK_ERROR,
      type: ErrorTypes.NETWORK_UNREACHABLE,
      severity: ErrorSeverity.ERROR,
      isRetryable: true,
      message: '网络不可达',
      details,
      suggestions: [
        '检查网络连接',
        '检查代理设置',
        '稍后重试'
      ]
    };
  }
}

/**
 * 增强型错误日志记录器
 */
class ErrorLogger {
  constructor(db) {
    this.db = db;
  }

  /**
   * 记录详细错误信息
   */
  async logError(errorInfo) {
    const {
      taskId,
      trademark,
      error,
      context = {},
      retryCount = 0
    } = errorInfo;

    // 分类错误
    const classification = ErrorClassifier.classify(error, context);

    const logEntry = {
      task_id: taskId,
      trademark: trademark,
      error_type: classification.type,
      error_category: classification.category,
      error_message: classification.message,
      error_details: JSON.stringify(classification.details),
      error_stack: error?.stack || '',
      proxy_used: context.proxy,
      timestamp: new Date().toISOString(),
      retry_count: retryCount
    };

    try {
      // 插入错误日志
      const stmt = this.db.prepare(`
        INSERT INTO error_logs 
        (task_id, trademark, error_type, error_category, error_message, error_details, error_stack, proxy_used, timestamp, retry_count)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(
        logEntry.task_id,
        logEntry.trademark,
        logEntry.error_type,
        logEntry.error_category,
        logEntry.error_message,
        logEntry.error_details,
        logEntry.error_stack,
        logEntry.proxy_used,
        logEntry.timestamp,
        logEntry.retry_count
      );

      // 更新错误统计
      await this.updateErrorStatistics(classification);

      // 记录到应用日志
      logger.error(`[${classification.category}] ${classification.type}`, {
        taskId,
        trademark,
        category: classification.category,
        type: classification.type,
        message: classification.message,
        suggestions: classification.suggestions
      });

      return classification;
    } catch (dbError) {
      logger.error('Failed to log error to database', { 
        originalError: error?.message,
        dbError: dbError.message 
      });
      return classification;
    }
  }

  /**
   * 更新错误统计
   */
  async updateErrorStatistics(classification) {
    const today = new Date().toISOString().split('T')[0];
    
    try {
      const stmt = this.db.prepare(`
        INSERT INTO error_statistics (date, error_category, error_type, count, last_occurrence)
        VALUES (?, ?, ?, 1, ?)
        ON CONFLICT(date, error_category, error_type) 
        DO UPDATE SET 
          count = count + 1,
          last_occurrence = ?
      `);
      
      stmt.run(
        today,
        classification.category,
        classification.type,
        classification.context?.timestamp || new Date().toISOString(),
        classification.context?.timestamp || new Date().toISOString()
      );
    } catch (error) {
      logger.error('Failed to update error statistics', { error: error.message });
    }
  }

  /**
   * 获取错误统计
   */
  getErrorStatistics(dateRange = { days: 7 }) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - dateRange.days);
    const startDateStr = startDate.toISOString().split('T')[0];

    try {
      const stmt = this.db.prepare(`
        SELECT 
          date,
          error_category,
          error_type,
          count,
          last_occurrence
        FROM error_statistics
        WHERE date >= ?
        ORDER BY date DESC, count DESC
      `);
      
      return stmt.all(startDateStr);
    } catch (error) {
      logger.error('Failed to get error statistics', { error: error.message });
      return [];
    }
  }

  /**
   * 获取任务错误详情
   */
  getTaskErrors(taskId) {
    try {
      const stmt = this.db.prepare(`
        SELECT *
        FROM error_logs
        WHERE task_id = ?
        ORDER BY timestamp DESC
      `);
      
      return stmt.all(taskId);
    } catch (error) {
      logger.error('Failed to get task errors', { error: error.message });
      return [];
    }
  }

  /**
   * 获取错误摘要（用于Dashboard）
   */
  getErrorSummary(dateRange = { days: 1 }) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - dateRange.days);
    const startDateStr = startDate.toISOString();

    try {
      // 按类别统计
      const categoryStats = this.db.prepare(`
        SELECT 
          error_category,
          COUNT(*) as count,
          COUNT(DISTINCT trademark) as affected_trademarks
        FROM error_logs
        WHERE timestamp >= ?
        GROUP BY error_category
        ORDER BY count DESC
      `).all(startDateStr);

      // 按类型统计
      const typeStats = this.db.prepare(`
        SELECT 
          error_type,
          error_category,
          COUNT(*) as count
        FROM error_logs
        WHERE timestamp >= ?
        GROUP BY error_type
        ORDER BY count DESC
        LIMIT 10
      `).all(startDateStr);

      // 代理错误统计
      const proxyStats = this.db.prepare(`
        SELECT 
          proxy_used,
          COUNT(*) as error_count
        FROM error_logs
        WHERE timestamp >= ? AND proxy_used IS NOT NULL
        GROUP BY proxy_used
        ORDER BY error_count DESC
        LIMIT 10
      `).all(startDateStr);

      // 最近错误
      const recentErrors = this.db.prepare(`
        SELECT 
          timestamp,
          trademark,
          error_category,
          error_type,
          error_message
        FROM error_logs
        WHERE timestamp >= ?
        ORDER BY timestamp DESC
        LIMIT 20
      `).all(startDateStr);

      return {
        categoryStats,
        typeStats,
        proxyStats,
        recentErrors,
        totalErrors: categoryStats.reduce((sum, s) => sum + s.count, 0)
      };
    } catch (error) {
      logger.error('Failed to get error summary', { error: error.message });
      return {
        categoryStats: [],
        typeStats: [],
        proxyStats: [],
        recentErrors: [],
        totalErrors: 0
      };
    }
  }
}

module.exports = {
  ErrorClassifier,
  ErrorLogger,
  ErrorCategories,
  ErrorTypes,
  ErrorSeverity
};
