/**
 * Escapes user input before using it inside a RegExp so a search string like
 * ".*" or "$" can't alter query semantics or cause ReDoS via special chars.
 */
export const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Builds a consistent pagination metadata object for list responses.
 */
export const buildPaginationMeta = (total, page, limit) => {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    total,
    page,
    limit,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
};
