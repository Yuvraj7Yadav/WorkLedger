const express = require("express");
const router = express.Router();
const adminAccessRequestController = require("../controllers/adminAccessRequestController");
const { authenticate, authorize } = require("../middleware/auth");

// All admin routes strictly require authenticated Admin privileges
router.use(authenticate, authorize("ADMIN"));

// Access request management endpoints
router.get("/access-requests", adminAccessRequestController.getAllAccessRequests);

// Unified approval, rejection, and resend-invitation endpoints
router.patch("/access-requests/:id/approve", adminAccessRequestController.approveAccessRequest);
router.patch("/access-requests/:id/reject", adminAccessRequestController.rejectAccessRequest);
router.post("/access-requests/:id/resend-invitation", adminAccessRequestController.resendAccessRequestInvitation);

// Explicit sub-resource routes for convenience
router.patch("/access-requests/employer/:id/approve", adminAccessRequestController.approveAccessRequest);
router.patch("/access-requests/employer/:id/reject", adminAccessRequestController.rejectAccessRequest);
router.post("/access-requests/employer/:id/resend-invitation", adminAccessRequestController.resendAccessRequestInvitation);
router.patch("/access-requests/staff/:id/approve", adminAccessRequestController.approveAccessRequest);
router.patch("/access-requests/staff/:id/reject", adminAccessRequestController.rejectAccessRequest);
router.post("/access-requests/staff/:id/resend-invitation", adminAccessRequestController.resendAccessRequestInvitation);

module.exports = router;
