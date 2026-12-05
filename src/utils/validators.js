// Shared input validators for request bodies

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isOptionalString(value) {
  return value === undefined || value === null || typeof value === 'string';
}

/**
 * Parse a positive integer from a number or an integer string.
 * Returns null for anything else ("3abc", 1.9, [5], 0, -1).
 */
function parsePositiveInteger(value) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

const ORDER_STATUSES = Object.freeze(['pending', 'paid', 'failed']);
const DEFAULT_PAGE_LIMIT = 10;
const MAX_PAGE_LIMIT = 50;

/**
 * Validate and normalize the member order-list query (status, page, limit).
 * limit above MAX_PAGE_LIMIT is capped; other bad values are rejected.
 */
function parseOrderListQuery({ status, page, limit } = {}) {
  if (status !== undefined && !ORDER_STATUSES.includes(status)) {
    return { valid: false, message: 'status 必須為 pending、paid 或 failed' };
  }

  const parsedPage = page === undefined ? 1 : parsePositiveInteger(page);
  if (parsedPage === null) {
    return { valid: false, message: 'page 必須為正整數' };
  }

  const parsedLimit = limit === undefined ? DEFAULT_PAGE_LIMIT : parsePositiveInteger(limit);
  if (parsedLimit === null) {
    return { valid: false, message: 'limit 必須為正整數' };
  }

  return {
    valid: true,
    status,
    page: parsedPage,
    limit: Math.min(parsedLimit, MAX_PAGE_LIMIT)
  };
}

module.exports = {
  parseOrderListQuery,
  isNonEmptyString,
  isOptionalString,
  parsePositiveInteger
};
