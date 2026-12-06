const assert = require("assert");
const mongoose = require("mongoose");

async function runPlacementFormalizationTests() {
    console.log("================================================================================");
    console.log("   OFFER ACCEPTANCE -> PLACEMENT / AGREEMENT / SUPERVISOR FORMALIZATION TESTS");
    console.log("================================================================================");

    const agreementCtrlPath = require.resolve("../controllers/agreementController");
    const appCtrlPath = require.resolve("../controllers/applicationController");
    const instCtrlPath = require.resolve("../controllers/institutionalController");
    const agreementModelPath = require.resolve("../models/Agreement");
    const signatureModelPath = require.resolve("../models/Signature");
    const offerModelPath = require.resolve("../models/Offer");
    const applicationModelPath = require.resolve("../models/Application");
    const employerModelPath = require.resolve("../models/Employer");
    const userModelPath = require.resolve("../models/User");
    const auditModelPath = require.resolve("../models/AuditEntry");
    const hourLogModelPath = require.resolve("../models/HourLog");
    const creditApprovalModelPath = require.resolve("../models/CreditApproval");

    const savedCache = {};
    for (const p of [
        agreementCtrlPath, appCtrlPath, instCtrlPath,
        agreementModelPath, signatureModelPath, offerModelPath,
        applicationModelPath, employerModelPath, userModelPath,
        auditModelPath, hourLogModelPath, creditApprovalModelPath
    ]) {
        savedCache[p] = require.cache[p];
        delete require.cache[p];
    }

    const db = {
        users: [],
        employers: [],
        applications: [],
        offers: [],
        agreements: [],
        signatures: [],
        audits: []
    };

    const wrapDoc = (col, data) => ({
        ...data,
        _id: data._id || new mongoose.Types.ObjectId(),
        toObject() { return { ...this }; },
        async save() {
            const idx = col.findIndex((x) => String(x._id) === String(this._id));
            if (idx >= 0) col[idx] = this;
            else col.push(this);
            return this;
        }
    });

    const matchQuery = (doc, q = {}) => {
        for (const [k, v] of Object.entries(q)) {
            if (v && typeof v === "object" && v.$nin) {
                if (v.$nin.some((item) => String(item) === String(doc[k]))) return false;
            } else if (v && typeof v === "object" && v.$ne !== undefined) {
                if (String(doc[k]) === String(v.$ne)) return false;
            } else if (k === "$or") {
                if (!v.some((clause) => matchQuery(doc, clause))) return false;
            } else if (String(doc[k]) !== String(v)) {
                return false;
            }
        }
        return true;
    };

    const makeChain = (items) => {
        const chain = {
            _items: items,
            populate() { return chain; },
            select() { return chain; },
            sort() { return chain; },
            lean() { return Promise.resolve(chain._items.map((d) => ({ ...d }))); },
            then(resolve, reject) {
                return Promise.resolve(chain._items).then(resolve, reject);
            }
        };
        return chain;
    };

    const mockAgreement = {
        find(q = {}) { return makeChain(db.agreements.filter((d) => matchQuery(d, q))); },
        findOne(q = {}) {
            const found = db.agreements.find((d) => matchQuery(d, q)) || null;
            return makeChain(found);
        },
        findById(id) {
            const found = db.agreements.find((d) => String(d._id) === String(id)) || null;
            return makeChain(found);
        },
        async create(doc) {
            const rec = wrapDoc(db.agreements, doc);
            db.agreements.push(rec);
            return rec;
        }
    };

    const mockSignature = {
        find(q = {}) { return makeChain(db.signatures.filter((d) => matchQuery(d, q))); },
        findOne(q = {}) {
            const found = db.signatures.find((d) => matchQuery(d, q)) || null;
            return makeChain(found);
        },
        async insertMany(docs) {
            const inserted = docs.map((d) => {
                const rec = wrapDoc(db.signatures, d);
                db.signatures.push(rec);
                return rec;
            });
            return inserted;
        },
        async countDocuments(q = {}) {
            return db.signatures.filter((d) => matchQuery(d, q)).length;
        },
        async findOneAndUpdate(filter, update, opts = {}) {
            let rec = db.signatures.find((d) => matchQuery(d, filter));
            if (!rec && opts.upsert) {
                const seed = { ...filter, ...(update.$setOnInsert || {}), ...Object.fromEntries(Object.entries(update).filter(([k]) => !k.startsWith("$"))) };
                rec = wrapDoc(db.signatures, seed);
                db.signatures.push(rec);
                return rec;
            }
            if (rec) {
                for (const [k, v] of Object.entries(update)) {
                    if (!k.startsWith("$")) rec[k] = v;
                }
            }
            return rec || null;
        }
    };

    const mockOffer = {
        find(q = {}) { return makeChain(db.offers.filter((d) => matchQuery(d, q))); },
        findOne(q = {}) {
            const found = db.offers.find((d) => matchQuery(d, q)) || null;
            return makeChain(found);
        },
        findById(id) {
            const found = db.offers.find((d) => String(d._id) === String(id)) || null;
            return makeChain(found);
        },
        async findByIdAndUpdate(id, update) {
            const found = db.offers.find((d) => String(d._id) === String(id)) || null;
            if (found) Object.assign(found, update);
            return found;
        },
        async create(doc) {
            const rec = wrapDoc(db.offers, doc);
            db.offers.push(rec);
            return rec;
        }
    };

    const mockApplication = {
        findById(id) {
            const found = db.applications.find((d) => String(d._id) === String(id)) || null;
            return makeChain(found);
        },
        async findByIdAndUpdate(id, update) {
            const found = db.applications.find((d) => String(d._id) === String(id)) || null;
            if (found) Object.assign(found, update);
            return found;
        }
    };

    const mockEmployer = {
        findById(id) {
            const found = db.employers.find((d) => String(d._id) === String(id)) || null;
            return makeChain(found);
        }
    };

    const mockUser = {
        find(q = {}) { return makeChain(db.users.filter((d) => matchQuery(d, q))); },
        findOne(q = {}) {
            const found = db.users.find((d) => matchQuery(d, q)) || null;
            return makeChain(found);
        },
        findById(id) {
            const found = db.users.find((d) => String(d._id) === String(id)) || null;
            return makeChain(found);
        }
    };

    const mockAudit = { async create(d) { db.audits.push(d); return d; } };
    const mockEmptyModel = {
        find() { return makeChain([]); },
        findOne() { return makeChain(null); }
    };

    const resMock = () => ({
        statusCode: 200,
        body: null,
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; }
    });

    try {
        require.cache[agreementModelPath] = { id: agreementModelPath, filename: agreementModelPath, loaded: true, exports: mockAgreement };
        require.cache[signatureModelPath] = { id: signatureModelPath, filename: signatureModelPath, loaded: true, exports: mockSignature };
        require.cache[offerModelPath] = { id: offerModelPath, filename: offerModelPath, loaded: true, exports: mockOffer };
        require.cache[applicationModelPath] = { id: applicationModelPath, filename: applicationModelPath, loaded: true, exports: mockApplication };
        require.cache[employerModelPath] = { id: employerModelPath, filename: employerModelPath, loaded: true, exports: mockEmployer };
        require.cache[userModelPath] = { id: userModelPath, filename: userModelPath, loaded: true, exports: mockUser };
        require.cache[auditModelPath] = { id: auditModelPath, filename: auditModelPath, loaded: true, exports: mockAudit };
        require.cache[hourLogModelPath] = { id: hourLogModelPath, filename: hourLogModelPath, loaded: true, exports: mockEmptyModel };
        require.cache[creditApprovalModelPath] = { id: creditApprovalModelPath, filename: creditApprovalModelPath, loaded: true, exports: mockEmptyModel };

        const agreementController = require("../controllers/agreementController");
        const applicationController = require("../controllers/applicationController");
        const institutionalController = require("../controllers/institutionalController");

        const studentId = new mongoose.Types.ObjectId();
        const empAdminId = new mongoose.Types.ObjectId();
        const employerId = new mongoose.Types.ObjectId();
        const coordinatorId = new mongoose.Types.ObjectId();
        const oppId = new mongoose.Types.ObjectId();
        const appId = new mongoose.Types.ObjectId();
        const offerId = new mongoose.Types.ObjectId();

        const studentUser = { _id: studentId, role: "STUDENT", name: "Test Student", department: "CSE", isActive: true };
        const empAdminUser = { _id: empAdminId, role: "EMPLOYER_ADMIN", name: "Test Employer Admin", isActive: true };
        const coordUser = { _id: coordinatorId, role: "INTERNSHIP_COORDINATOR", name: "Coord", isActive: true };
        db.users.push(studentUser, empAdminUser, coordUser);
        db.employers.push({ _id: employerId, organisationName: "Acme", primaryAdminId: empAdminId });

        db.applications.push(wrapDoc(db.applications, {
            _id: appId,
            studentId,
            opportunityId: { _id: oppId, employerId, stipend: { amount: 8000, currency: "INR", period: "MONTHLY" } },
            status: "OFFERED"
        }));
        db.offers.push(wrapDoc(db.offers, {
            _id: offerId,
            applicationId: appId,
            studentId,
            opportunityId: oppId,
            employerId,
            status: "PENDING"
        }));

        // [TEST 1] Offer acceptance with ZERO Faculty Supervisors creates DRAFT Agreement instead of silently skipping
        console.log("\n[TEST 1] acceptOffer creates DRAFT Agreement when no Faculty Supervisor exists yet");
        const r1 = resMock();
        await applicationController.acceptOffer({ params: { id: String(appId) }, user: studentUser, ip: "127.0.0.1" }, r1);
        assert.strictEqual(r1.statusCode, 200);
        assert.ok(r1.body.agreement, "acceptOffer must create Agreement even without active Faculty Supervisor");
        assert.strictEqual(r1.body.agreement.status, "DRAFT");
        assert.strictEqual(r1.body.agreement.facultySupervisorId, null);
        assert.strictEqual(db.signatures.length, 2, "Should create Student + Employer signature slots while awaiting Faculty");
        console.log("PASS: DRAFT Agreement and 2 initial signature slots created.");

        // [TEST 2] Student and Employer signing a DRAFT agreement cannot mark it EXECUTED until Faculty is assigned and signs
        console.log("\n[TEST 2] DRAFT Agreement cannot execute before Faculty assignment and 3rd signature");
        const agrId = r1.body.agreement._id;
        const rSignStu = resMock();
        await agreementController.signAgreement({ params: { id: String(agrId) }, body: {}, user: studentUser }, rSignStu);
        assert.strictEqual(rSignStu.statusCode, 200);
        assert.strictEqual(rSignStu.body.isFullyExecuted, false);

        const rSignEmp = resMock();
        await agreementController.signAgreement({ params: { id: String(agrId) }, body: {}, user: empAdminUser }, rSignEmp);
        assert.strictEqual(rSignEmp.statusCode, 200);
        assert.strictEqual(rSignEmp.body.isFullyExecuted, false);
        assert.strictEqual(db.agreements[0].status, "DRAFT", "Agreement must remain DRAFT without Faculty signature");
        console.log("PASS: Agreement remained DRAFT despite 2 signatures while Faculty unassigned.");

        // [TEST 3] Orphaned ACCEPTED offer without Agreement appears in getPlacements().pendingFormalizationOffers
        console.log("\n[TEST 3] getPlacements surfaces pre-fix accepted Offers lacking an Agreement");
        const legacyOfferId = new mongoose.Types.ObjectId();
        db.offers.push(wrapDoc(db.offers, {
            _id: legacyOfferId,
            studentId,
            employerId,
            opportunityId: oppId,
            status: "ACCEPTED",
            acceptedAt: new Date()
        }));
        const rPlacements = resMock();
        await institutionalController.getPlacements({ user: coordUser }, rPlacements);
        assert.strictEqual(rPlacements.statusCode, 200);
        assert.strictEqual(rPlacements.body.placements.length, 1);
        assert.strictEqual(rPlacements.body.pendingFormalizationOffers.length, 1);
        assert.strictEqual(String(rPlacements.body.pendingFormalizationOffers[0]._id), String(legacyOfferId));
        console.log("PASS: Coordinator sees both DRAFT Agreement and un-agreemented accepted Offer.");

        // [TEST 4] Coordinator assigning Faculty Supervisor transitions DRAFT -> PENDING_SIGNATURE and adds 3rd Signature
        console.log("\n[TEST 4] assignFacultySupervisor transitions DRAFT -> PENDING_SIGNATURE and completes tripartite execution");
        const facId = new mongoose.Types.ObjectId();
        const facUser = { _id: facId, role: "FACULTY_SUPERVISOR", name: "Dr. Ayesha", department: "Computer Science", isActive: true };
        db.users.push(facUser);

        const rAssign = resMock();
        await institutionalController.assignFacultySupervisor({
            params: { id: String(agrId) },
            body: { facultySupervisorId: String(facId) },
            user: coordUser
        }, rAssign);
        assert.strictEqual(rAssign.statusCode, 200);
        assert.strictEqual(db.agreements[0].status, "PENDING_SIGNATURE");
        assert.strictEqual(String(db.agreements[0].facultySupervisorId), String(facId));
        assert.strictEqual(db.signatures.length, 3);

        const rSignFac = resMock();
        await agreementController.signAgreement({ params: { id: String(agrId) }, body: {}, user: facUser }, rSignFac);
        assert.strictEqual(rSignFac.statusCode, 200);
        assert.strictEqual(rSignFac.body.isFullyExecuted, true);
        assert.strictEqual(db.agreements[0].status, "EXECUTED");
        console.log("PASS: Assigning Faculty enabled 3rd signature and full EXECUTED execution.");

        // [TEST 5] Reassigning Faculty Supervisor on EXECUTED Agreement reverts status to PENDING_SIGNATURE
        console.log("\n[TEST 5] Reassigning Faculty on EXECUTED Agreement reverts status to PENDING_SIGNATURE");
        const fac2Id = new mongoose.Types.ObjectId();
        db.users.push({ _id: fac2Id, role: "FACULTY_SUPERVISOR", name: "Dr. Second", isActive: true });
        const rReassign = resMock();
        await institutionalController.assignFacultySupervisor({
            params: { id: String(agrId) },
            body: { facultySupervisorId: String(fac2Id) },
            user: coordUser
        }, rReassign);
        assert.strictEqual(rReassign.statusCode, 200);
        assert.strictEqual(db.agreements[0].status, "PENDING_SIGNATURE");
        assert.strictEqual(db.agreements[0].signedAt, null);
        console.log("PASS: Post-execution faculty change reverted status to PENDING_SIGNATURE.");

        console.log("\n================================================================================");
        console.log("   ALL PLACEMENT / AGREEMENT FORMALIZATION TESTS PASSED!");
        console.log("================================================================================");
    } finally {
        for (const [p, entry] of Object.entries(savedCache)) {
            if (entry) require.cache[p] = entry;
            else delete require.cache[p];
        }
    }
}

runPlacementFormalizationTests().catch((err) => {
    console.error("\n[TEST FAILURE]:", err);
    process.exit(1);
});
