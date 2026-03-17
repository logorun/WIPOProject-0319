/**
 * Data Validators
 * Validation utilities for trademark data
 */

const { ValidationError } = require('./errors');

/**
 * Validate Nice class number
 * @param {string|number} classNum
 * @returns {boolean}
 */
const isValidNiceClass = (classNum) => {
  const num = parseInt(classNum, 10);
  return !isNaN(num) && num >= 1 && num <= 45;
};

/**
 * Validate country code (ISO 3166-1 alpha-2)
 * @param {string} code
 * @returns {boolean}
 */
const isValidCountryCode = (code) => {
  if (!code || typeof code !== 'string') return false;
  return /^[A-Z]{2}$/.test(code.toUpperCase());
};

/**
 * Validate date string (YYYY-MM-DD format)
 * @param {string} dateStr
 * @returns {boolean}
 */
const isValidDate = (dateStr) => {
  if (!dateStr) return false;
  const regex = /^\d{4}-\d{2}-\d{2}$/;
  if (!regex.test(dateStr)) return false;
  const date = new Date(dateStr);
  return !isNaN(date.getTime());
};

/**
 * Validate trademark type
 * @param {string} type
 * @returns {boolean}
 */
const isValidTrademarkType = (type) => {
  const validTypes = ['Word', 'Figurative', '3D', 'Sound', 'Position', 'Pattern', 'Color', 'Hologram', 'Motion'];
  return validTypes.includes(type);
};

/**
 * Validate goods/services entry
 * @param {object} entry
 * @returns {object} Validation result
 */
const validateGoodsServices = (entry) => {
  const errors = [];

  if (!entry.class) {
    errors.push('Missing class number');
  } else if (!isValidNiceClass(entry.class)) {
    errors.push(`Invalid Nice class: ${entry.class}`);
  }

  if (!entry.description) {
    errors.push('Missing description');
  } else if (typeof entry.description !== 'string' || entry.description.length < 3) {
    errors.push('Description too short');
  }

  return {
    valid: errors.length === 0,
    errors
  };
};

/**
 * Validate extended trademark data
 * @param {object} data
 * @returns {object} Validation result
 */
const validateExtendedData = (data) => {
  const errors = [];

  // Validate priority info
  if (data.priorityDate && !isValidDate(data.priorityDate)) {
    errors.push(`Invalid priority date: ${data.priorityDate}`);
  }

  if (data.priorityCountry && !isValidCountryCode(data.priorityCountry)) {
    errors.push(`Invalid priority country code: ${data.priorityCountry}`);
  }

  // Validate trademark type
  if (data.trademarkType && !isValidTrademarkType(data.trademarkType)) {
    errors.push(`Invalid trademark type: ${data.trademarkType}`);
  }

  // Validate agent country
  if (data.agentCountry && !isValidCountryCode(data.agentCountry)) {
    errors.push(`Invalid agent country code: ${data.agentCountry}`);
  }

  // Validate expiry date
  if (data.expiryDate && !isValidDate(data.expiryDate)) {
    errors.push(`Invalid expiry date: ${data.expiryDate}`);
  }

  // Validate renewal history
  if (data.renewalHistory && Array.isArray(data.renewalHistory)) {
    data.renewalHistory.forEach((date, idx) => {
      if (!isValidDate(date)) {
        errors.push(`Invalid renewal date at index ${idx}: ${date}`);
      }
    });
  }

  // Validate goods/services
  if (data.goodsServices && Array.isArray(data.goodsServices)) {
    data.goodsServices.forEach((entry, idx) => {
      const result = validateGoodsServices(entry);
      if (!result.valid) {
        errors.push(`Goods/services entry ${idx}: ${result.errors.join(', ')}`);
      }
    });
  }

  return {
    valid: errors.length === 0,
    errors
  };
};

/**
 * Validate task options
 * @param {object} options
 * @returns {object} Normalized options
 */
const validateTaskOptions = (options = {}) => {
  const defaults = {
    detailed: false,
    includeImages: true,
    includeGoodsServices: true,
    includePriority: true,
    includeAgent: true,
    maxResults: 20
  };

  const normalized = {
    detailed: Boolean(options.detailed ?? defaults.detailed),
    includeImages: Boolean(options.includeImages ?? defaults.includeImages),
    includeGoodsServices: Boolean(options.includeGoodsServices ?? defaults.includeGoodsServices),
    includePriority: Boolean(options.includePriority ?? defaults.includePriority),
    includeAgent: Boolean(options.includeAgent ?? defaults.includeAgent),
    maxResults: Math.min(Math.max(parseInt(options.maxResults) || defaults.maxResults, 1), 100)
  };

  return normalized;
};

/**
 * Sanitize trademark name for search
 * @param {string} name
 * @returns {string}
 */
const sanitizeTrademark = (name) => {
  if (!name) return '';
  return name
    .trim()
    .replace(/[<>"']/g, '')  // Remove dangerous chars
    .substring(0, 200);        // Limit length
};

/**
 * Validate trademark batch request
 * @param {object} request
 * @returns {object} Validation result
 */
const validateBatchRequest = (request) => {
  const errors = [];

  if (!request.trademarks || !Array.isArray(request.trademarks)) {
    errors.push('Missing or invalid trademarks array');
  } else {
    if (request.trademarks.length === 0) {
      errors.push('Trademarks array is empty');
    }
    if (request.trademarks.length > 100) {
      errors.push('Too many trademarks (max 100)');
    }
    request.trademarks.forEach((tm, idx) => {
      if (!tm || typeof tm !== 'string') {
        errors.push(`Invalid trademark at index ${idx}`);
      }
    });
  }

  // Validate callback URL if provided
  if (request.callbackUrl) {
    try {
      new URL(request.callbackUrl);
    } catch {
      errors.push('Invalid callback URL');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: request.trademarks ? request.trademarks.map(sanitizeTrademark) : []
  };
};

module.exports = {
  isValidNiceClass,
  isValidCountryCode,
  isValidDate,
  isValidTrademarkType,
  validateGoodsServices,
  validateExtendedData,
  validateTaskOptions,
  validateBatchRequest,
  sanitizeTrademark
};
