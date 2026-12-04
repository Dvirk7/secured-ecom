// middleware/validation.js
// Input validation and sanitization.
//
// Security improvements over the original:
//   • Password policy upgraded: min 8 chars, must contain upper, lower, digit
//     Why: 6-char passwords have a tiny brute-force search space (~300M combos).
//          NIST SP 800-63B recommends at least 8 chars for user-set passwords.
//   • mongoSanitize: strips $-prefixed keys from req.body to prevent NoSQL injection
//     Why: MongoDB operators in user input (e.g. {"password": {"$gt": ""}}) can
//          bypass authentication entirely if not stripped.
//   • XSS sanitization via escape() on string fields.
//   • Price/stock limits added to prevent integer overflow abuse.

import { body, validationResult } from 'express-validator';

// ── NoSQL Injection Sanitizer ─────────────────────────────────────────────────
// Recursively removes keys starting with '$' or containing '.' to block
// MongoDB operator injection attacks.
function stripMongoOperators(obj) {
  if (typeof obj !== 'object' || obj === null) return obj;
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else {
      stripMongoOperators(obj[key]);
    }
  }
  return obj;
}

/**
 * mongoSanitize middleware
 * Apply EARLY in the request pipeline (before route handlers).
 * Why: Prevents {"phone": {"$gt": ""}} style NoSQL injection in login/register.
 */
export function mongoSanitize(req, res, next) {
  if (req.body) stripMongoOperators(req.body);
  if (req.query) stripMongoOperators(req.query);
  if (req.params) stripMongoOperators(req.params);
  next();
}

// ── Password policy helper ────────────────────────────────────────────────────
// Validates: min 8 chars, at least one uppercase, one lowercase, one digit.
// Why: Simple length-only policies are insufficient. Complexity rules
// significantly reduce the success rate of dictionary and brute-force attacks.
const strongPassword = body('password')
  .isLength({ min: 8 })
  .withMessage('Password must be at least 8 characters')
  .matches(/[A-Z]/)
  .withMessage('Password must contain at least one uppercase letter')
  .matches(/[a-z]/)
  .withMessage('Password must contain at least one lowercase letter')
  .matches(/[0-9]/)
  .withMessage('Password must contain at least one number');

// ── User Registration Validation ──────────────────────────────────────────────
export const validateUser = [
  body('name')
    .trim()
    .escape()
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be 2–100 characters'),
  body('phone')
    .trim()
    .isLength({ min: 7, max: 15 })
    .withMessage('Phone must be 7–15 digits')
    .matches(/^[0-9]+$/)
    .withMessage('Phone number must contain only digits'),
  body('address')
    .trim()
    .escape()
    .isLength({ min: 1, max: 300 })
    .withMessage('Address is required and must be under 300 characters'),
  strongPassword,
];

// ── Seller Registration Validation ───────────────────────────────────────────
export const validateSeller = [
  body('name')
    .trim()
    .escape()
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be 2–100 characters'),
  body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Invalid email address'),
  strongPassword,
];

// ── Product Validation ────────────────────────────────────────────────────────
export const validateProduct = [
  body('name')
    .trim()
    .escape()
    .isLength({ min: 2, max: 200 })
    .withMessage('Product name must be 2–200 characters'),
  body('price')
    .isFloat({ min: 0, max: 1_000_000 })
    .withMessage('Price must be between 0 and 1,000,000'),
  body('description')
    .trim()
    .isLength({ min: 10, max: 5000 })
    .withMessage('Description must be 10–5000 characters'),
  body('category')
    .trim()
    .escape()
    .isLength({ min: 2, max: 100 })
    .withMessage('Category must be 2–100 characters'),
  body('stock')
    .isInt({ min: 0, max: 1_000_000 })
    .withMessage('Stock must be 0–1,000,000'),
  body('image')
    .optional()
    .isString()
    .isLength({ max: 500 })
    .withMessage('Image must be a string under 500 chars'),
];

// ── Login Validation ──────────────────────────────────────────────────────────
export const validateLogin = [
  body('phone')
    .optional()
    .trim()
    .matches(/^[0-9]+$/)
    .withMessage('Phone number must contain only digits'),
  body('password')
    .notEmpty()
    .withMessage('Password is required'),
];

export const validateSellerLogin = [
  body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Invalid email address'),
  body('password')
    .notEmpty()
    .withMessage('Password is required'),
];

// ── Validation Error Handler ──────────────────────────────────────────────────
export const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    // Only return the first error message to avoid leaking schema details
    const firstError = errors.array()[0];
    return res.status(400).json({
      error: firstError.msg,
      field: firstError.path,
    });
  }
  next();
};
