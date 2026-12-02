import express from 'express';
import {
  createEnquiry,
  getEnquiries,
  getEnquiryById,
  updateEnquiryStatus,
  deleteEnquiry,
} from './enquiry.controller.js';

const router = express.Router();

// Public endpoint for patients to submit enquiry from website
router.post('/', createEnquiry);

// Admin / Ops endpoints to query and manage patient enquiries
router.get('/', getEnquiries);
router.get('/:id', getEnquiryById);
router.patch('/:id', updateEnquiryStatus);
router.delete('/:id', deleteEnquiry);

export default router;
