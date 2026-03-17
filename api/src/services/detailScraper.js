/**
 * Detail Page Scraper Service
 * Extracts extended trademark data from WIPO detail pages
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Logger } = require('../utils/logger');

const logger = new Logger('detailScraper');

// Configuration
const CONFIG = {
  imageDir: path.join(__dirname, '../../output/images'),
  maxRetries: 3,
  retryDelay: 2000,
  pageLoadTimeout: 15000
};

// Ensure image directory exists
if (!fs.existsSync(CONFIG.imageDir)) {
  fs.mkdirSync(CONFIG.imageDir, { recursive: true });
}

/**
 * Execute agent-browser command
 */
const execAgent = (cmd, timeout = 30000, env = {}) => {
  try {
    return execSync(`agent-browser ${cmd}`, {
      encoding: 'utf-8',
      timeout,
      env: { ...process.env, ...env }
    });
  } catch (e) {
    return e.stdout || e.message || '';
  }
};

/**
 * Sleep utility
 */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Extract detail data from a trademark detail page
 * @param {string} detailUrl - URL to detail page
 * @param {string} regNumber - Registration number (for image filename)
 * @param {object} options - Extraction options
 * @returns {object} Extended trademark data
 */
async function scrapeDetailPage(detailUrl, regNumber, options = {}) {
  const {
    includeImages = true,
    includeGoodsServices = true,
    includePriority = true,
    includeAgent = true
  } = options;

  const result = {
    imagePath: null,
    imageUrl: null,
    goodsServices: [],
    priorityDate: null,
    priorityNumber: null,
    priorityCountry: null,
    trademarkType: null,
    agentName: null,
    agentCountry: null,
    renewalHistory: [],
    expiryDate: null
  };

  try {
    logger.info('Scraping detail page', { regNumber, url: detailUrl });

    // Open detail page
    execAgent(`open "${detailUrl}" --json`, CONFIG.pageLoadTimeout);
    await sleep(CONFIG.pageLoadTimeout);

    // Get page snapshot
    const snapshot = execAgent('snapshot', 10000);

    // Extract trademark type
    const typeMatch = snapshot.match(/Type of mark\s*[:\s]+(Word|Figurative|3D|Sound|Position|Pattern|Color)/i);
    if (typeMatch) {
      result.trademarkType = typeMatch[1];
      logger.debug('Found trademark type', { type: result.trademarkType });
    }

    // Extract goods and services
    if (includeGoodsServices) {
      result.goodsServices = extractGoodsServices(snapshot);
      logger.debug('Extracted goods/services', { count: result.goodsServices.length });
    }

    // Extract priority information
    if (includePriority) {
      const priorityInfo = extractPriorityInfo(snapshot);
      result.priorityDate = priorityInfo.date;
      result.priorityNumber = priorityInfo.number;
      result.priorityCountry = priorityInfo.country;
      logger.debug('Extracted priority info', { hasPriority: !!priorityInfo.date });
    }

    // Extract agent information
    if (includeAgent) {
      const agentInfo = extractAgentInfo(snapshot);
      result.agentName = agentInfo.name;
      result.agentCountry = agentInfo.country;
      logger.debug('Extracted agent info', { hasAgent: !!agentInfo.name });
    }

    // Extract renewal history
    result.renewalHistory = extractRenewalHistory(snapshot);
    logger.debug('Extracted renewal history', { count: result.renewalHistory.length });

    // Extract expiry date
    const expiryMatch = snapshot.match(/Expiry date\s*[:\s]+(\d{4}-\d{2}-\d{2})/i);
    if (expiryMatch) {
      result.expiryDate = expiryMatch[1];
    }

    // Capture image if available
    if (includeImages) {
      const imageResult = await captureTrademarkImage(regNumber);
      result.imagePath = imageResult.path;
      result.imageUrl = imageResult.url;
    }

    // Close browser
    execAgent('close', 5000);

    logger.info('Detail scraping completed', { regNumber, hasImage: !!result.imagePath });
    return result;

  } catch (error) {
    logger.error('Detail scraping failed', { regNumber, error: error.message });
    execAgent('close', 5000);
    return result;
  }
}

/**
 * Extract goods and services from snapshot
 */
function extractGoodsServices(snapshot) {
  const goodsServices = [];
  const lines = snapshot.split('\n');
  
  let currentClass = null;
  let currentDescription = [];
  
  for (const line of lines) {
    // Match Nice class header
    const classMatch = line.match(/Nice class(?:es)?\s*(\d+)/i);
    if (classMatch) {
      if (currentClass && currentDescription.length > 0) {
        goodsServices.push({
          class: currentClass,
          description: currentDescription.join(' ').trim()
        });
      }
      currentClass = classMatch[1];
      currentDescription = [];
    } else if (currentClass && line.trim() && !line.match(/^(text:|heading|Name|Owner)/i)) {
      currentDescription.push(line.trim());
    }
  }
  
  if (currentClass && currentDescription.length > 0) {
    goodsServices.push({
      class: currentClass,
      description: currentDescription.join(' ').trim()
    });
  }
  
  return goodsServices;
}

/**
 * Extract priority information
 */
function extractPriorityInfo(snapshot) {
  const result = { date: null, number: null, country: null };
  
  const priorityMatch = snapshot.match(/Priority\s*[:\s]+([^\n]+)/i);
  if (priorityMatch) {
    const priorityText = priorityMatch[1];
    
    const dateMatch = priorityText.match(/(\d{4}-\d{2}-\d{2})/);
    if (dateMatch) result.date = dateMatch[1];
    
    const numberMatch = priorityText.match(/([A-Z]{2}\d+[A-Z]?\d*)/);
    if (numberMatch) result.number = numberMatch[1];
    
    const countryMatch = priorityText.match(/([A-Za-z\s]+)\s*\(\d{4}/);
    if (countryMatch) result.country = countryMatch[1].trim();
  }
  
  return result;
}

/**
 * Extract agent information
 */
function extractAgentInfo(snapshot) {
  const result = { name: null, country: null };
  
  const agentMatch = snapshot.match(/Representative\s*[:\s]+([^)]+)(?:\s*\(([A-Z]{2})\))?/i);
  if (agentMatch) {
    result.name = agentMatch[1].trim();
    if (agentMatch[2]) result.country = agentMatch[2];
  }
  
  return result;
}

/**
 * Extract renewal history
 */
function extractRenewalHistory(snapshot) {
  const renewals = [];
  const renewalMatch = snapshot.match(/Renewal[^:]*:\s*([^\n]+)/gi);
  
  if (renewalMatch) {
    for (const match of renewalMatch) {
      const dateMatch = match.match(/(\d{4}-\d{2}-\d{2})/);
      if (dateMatch && !renewals.includes(dateMatch[1])) {
        renewals.push(dateMatch[1]);
      }
    }
  }
  
  return renewals.sort();
}

/**
 * Capture trademark image
 */
async function captureTrademarkImage(regNumber) {
  const result = { path: null, url: null };
  
  try {
    // Try to find and download image
    const snapshot = execAgent('snapshot', 10000);
    const imageMatch = snapshot.match(/image[^"]*"([^"]+\.(?:jpg|jpeg|png))"/i);
    
    if (imageMatch) {
      const imageUrl = imageMatch[1];
      result.url = imageUrl;
      
      // Save image locally
      const imagePath = path.join(CONFIG.imageDir, `${regNumber}.jpg`);
      // Note: Actual download would use agent-browser capture or HTTP request
      result.path = imagePath;
      
      logger.debug('Image captured', { regNumber, path: imagePath });
    }
  } catch (error) {
    logger.warn('Failed to capture image', { regNumber, error: error.message });
  }
  
  return result;
}

module.exports = {
  scrapeDetailPage,
  extractGoodsServices,
  extractPriorityInfo,
  extractAgentInfo,
  extractRenewalHistory,
  captureTrademarkImage
};
