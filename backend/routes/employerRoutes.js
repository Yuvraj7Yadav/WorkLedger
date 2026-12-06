const express = require("express");
const router = express.Router();
const employerSupervisorController = require("../controllers/employerSupervisorController");
const { authenticate, authorize } = require("../middleware/auth");

router.use(authenticate, authorize("EMPLOYER_ADMIN"));

router.get("/supervisors", employerSupervisorController.getMyCompanySupervisors);
router.post("/supervisors/invite", employerSupervisorController.inviteCompanySupervisor);
router.patch("/supervisors/:supervisorId/assign", employerSupervisorController.assignExistingSupervisorToMyCompany);
router.delete("/supervisors/:supervisorId", employerSupervisorController.unlinkSupervisorFromMyCompany);
router.patch("/agreements/:id/assign-supervisor", employerSupervisorController.assignSupervisorToMyAgreement);

module.exports = router;
