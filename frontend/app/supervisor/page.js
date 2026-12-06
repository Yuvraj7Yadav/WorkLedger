"use client";

import React, { useState, useEffect, useSyncExternalStore } from "react";
import { useCurrentUser } from "../../lib/useCurrentUser";
import api from "../../lib/api";

function subscribeHash(cb) {
  window.addEventListener("hashchange", cb);
  window.addEventListener("popstate", cb);
  window.addEventListener("p15_nav", cb);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.removeEventListener("popstate", cb);
    window.removeEventListener("p15_nav", cb);
  };
}
function getHashSnapshot() {
  return window.location.hash;
}
function getHashServerSnapshot() {
  return "";
}

export default function SupervisorDashboard() {
  const user = useCurrentUser();
  const hash = useSyncExternalStore(subscribeHash, getHashSnapshot, getHashServerSnapshot);
  const activeSection = hash.startsWith("#") ? hash.slice(1) : "";

  const [stats, setStats] = useState({
    completedEvaluations: 0,
    pendingHourLogs: 0
  });

  const [pendingHours, setPendingHours] = useState([]);
  const [agreements, setAgreements] = useState([]);
  const [submittedEvaluations, setSubmittedEvaluations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [verifyingId, setVerifyingId] = useState(null);
  const [remarks, setRemarks] = useState({});
  const [actionAlert, setActionAlert] = useState(null);
  const [evalFeedback, setEvalFeedback] = useState(null);

  // Evaluation Form state
  const [evalForm, setEvalForm] = useState({
    agreementId: "",
    score: 85,
    remarks: ""
  });
  const [isSubmittingEval, setIsSubmittingEval] = useState(false);

  // Smooth scroll to target section when hash changes or on navigation event
  useEffect(() => {
    function scrollToTarget() {
      const currentHash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
      const targetId = currentHash || "dashboard";
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (!currentHash) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    }

    const timer = setTimeout(scrollToTarget, 60);

    window.addEventListener("p15_nav", scrollToTarget);
    window.addEventListener("hashchange", scrollToTarget);
    window.addEventListener("popstate", scrollToTarget);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("p15_nav", scrollToTarget);
      window.removeEventListener("hashchange", scrollToTarget);
      window.removeEventListener("popstate", scrollToTarget);
    };
  }, [activeSection]);

  // Programmatic navigation for dashboard action links and cards
  const navigateToSection = (sectionId) => {
    const targetHash = sectionId ? `#${sectionId}` : "";
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, "", `/supervisor${targetHash}`);
    }
    window.dispatchEvent(new Event("p15_nav"));
    window.dispatchEvent(new Event("hashchange"));
    const el = document.getElementById(sectionId || "dashboard");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };

  useEffect(() => {
    let isMounted = true;
    async function fetchSupervisorData() {
      try {
        const [statsRes, hoursRes, agreementsRes, evalsRes] = await Promise.all([
          api.get("/api/dashboard/stats").catch(() => null),
          api.get("/api/hours/pending").catch(() => null),
          api.get("/api/agreements/my").catch(() => null),
          api.get("/api/evaluations/supervisor").catch(() => null)
        ]);

        if (isMounted) {
          if (statsRes?.stats) setStats(statsRes.stats);
          if (agreementsRes?.agreements) {
            setAgreements(agreementsRes.agreements);
            if (agreementsRes.agreements.length > 0) {
              setEvalForm((prev) => ({
                ...prev,
                agreementId: prev.agreementId || agreementsRes.agreements[0]._id
              }));
            }
          }
          if (evalsRes?.evaluations) {
            setSubmittedEvaluations(evalsRes.evaluations);
          }
          if (hoursRes?.pendingLogs) {
            setPendingHours(hoursRes.pendingLogs);
            if (hoursRes.pendingLogs.length > 0 && hoursRes.pendingLogs[0].agreementId?._id) {
              setEvalForm((prev) => ({
                ...prev,
                agreementId: prev.agreementId || hoursRes.pendingLogs[0].agreementId._id
              }));
            }
          }
        }
      } catch (err) {
        console.error("Failed to load supervisor data:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    fetchSupervisorData();
    return () => {
      isMounted = false;
    };
  }, []);

  const refreshData = async () => {
    try {
      const [statsRes, hoursRes, agreementsRes, evalsRes] = await Promise.all([
        api.get("/api/dashboard/stats").catch(() => null),
        api.get("/api/hours/pending").catch(() => null),
        api.get("/api/agreements/my").catch(() => null),
        api.get("/api/evaluations/supervisor").catch(() => null)
      ]);

      if (statsRes?.stats) setStats(statsRes.stats);
      if (hoursRes?.pendingLogs) setPendingHours(hoursRes.pendingLogs);
      if (agreementsRes?.agreements) setAgreements(agreementsRes.agreements);
      if (evalsRes?.evaluations) setSubmittedEvaluations(evalsRes.evaluations);
    } catch (err) {
      console.error("Failed to refresh supervisor data:", err);
    }
  };

  const handleVerify = async (hourLogId, decision) => {
    try {
      const userRemark = (remarks[hourLogId] || "").trim();
      if (decision === "REJECTED" && !userRemark) {
        alert("A rejection reason is required to explain why this work hour log is rejected.");
        return;
      }
      setVerifyingId(hourLogId);
      const note = decision === "APPROVED"
        ? (userRemark || "Verified by supervisor.")
        : userRemark;
      await api.post(`/api/hours/${hourLogId}/verify`, {
        decision,
        remarks: note
      });
      setActionAlert({
        type: "success",
        text: `Hour log successfully ${decision === "APPROVED" ? "approved" : "rejected"}.`
      });
      setRemarks((prev) => {
        const next = { ...prev };
        delete next[hourLogId];
        return next;
      });
      await refreshData();
    } catch (err) {
      alert(err.message || "Failed to verify hour log.");
    } finally {
      setVerifyingId(null);
    }
  };

  const evaluationByAgreementId = React.useMemo(() => {
    const map = new Map();
    submittedEvaluations.forEach((ev) => {
      const id = String(ev.agreementId?._id || ev.agreementId || "");
      if (id && !map.has(id)) {
        map.set(id, ev);
      }
    });
    return map;
  }, [submittedEvaluations]);

  const selectedEvaluation = React.useMemo(() => {
    if (!evalForm.agreementId) return null;
    const ev = evaluationByAgreementId.get(String(evalForm.agreementId));
    if (!ev) return null;
    return ["SUBMITTED", "COMPLETED"].includes(ev.status) ? ev : null;
  }, [evaluationByAgreementId, evalForm.agreementId]);

  const handleEvalSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingEval) return;

    if (!evalForm.agreementId) {
      setEvalFeedback({
        type: "error",
        text: "Please select a student placement agreement before submitting an evaluation."
      });
      return;
    }

    if (selectedEvaluation) {
      setEvalFeedback({
        type: "error",
        text: `An evaluation has already been submitted for this agreement (Score: ${selectedEvaluation.score}/100).`
      });
      return;
    }

    const numericScore = Number(evalForm.score);
    if (evalForm.score === "" || Number.isNaN(numericScore) || numericScore < 0 || numericScore > 100) {
      setEvalFeedback({
        type: "error",
        text: "Please enter a valid performance score between 0 and 100."
      });
      return;
    }

    try {
      setIsSubmittingEval(true);
      setEvalFeedback(null);
      const res = await api.post("/api/evaluations", {
        agreementId: evalForm.agreementId,
        score: numericScore,
        remarks: evalForm.remarks,
        status: "COMPLETED"
      });

      if (res?.evaluation) {
        setSubmittedEvaluations((prev) => {
          const filtered = prev.filter((item) => item._id !== res.evaluation._id);
          return [res.evaluation, ...filtered];
        });
      }

      const successText = `Student evaluation submitted and recorded (Score: ${numericScore}/100).`;
      setEvalFeedback({
        type: "success",
        text: successText
      });
      setActionAlert({
        type: "success",
        text: successText
      });
      setEvalForm((prev) => ({ ...prev, remarks: "" }));
      await refreshData();
    } catch (err) {
      const errorText = err.message || "Failed to submit evaluation.";
      setEvalFeedback({
        type: "error",
        text: errorText
      });
      if (err.status === 409) {
        await refreshData();
      }
    } finally {
      setIsSubmittingEval(false);
    }
  };

  // Derive unique students from agreements and pending logs
  const assignedStudents = React.useMemo(() => {
    const map = new Map();
    agreements.forEach((agr) => {
      if (agr.studentId?._id) {
        map.set(agr.studentId._id, {
          student: agr.studentId,
          agreement: agr,
          status: agr.status
        });
      }
    });
    pendingHours.forEach((log) => {
      if (log.studentId?._id && !map.has(log.studentId._id)) {
        map.set(log.studentId._id, {
          student: log.studentId,
          agreement: log.agreementId,
          status: "ACTIVE"
        });
      }
    });
    return Array.from(map.values());
  }, [agreements, pendingHours]);

  return (
    <div className="space-y-6 text-[var(--wl-text)]">
      {/* Toast Alert */}
      {actionAlert && (
        <div className="p-4 rounded-xl border bg-emerald-500/15 border-emerald-500/30 text-emerald-500 flex justify-between items-center text-xs">
          <span>{actionAlert.text}</span>
          <button type="button" onClick={() => setActionAlert(null)} className="uppercase font-bold">
            Dismiss
          </button>
        </div>
      )}

      {/* Welcome Banner */}
      <div
        id="dashboard"
        className={`p-6 rounded-2xl bg-[var(--wl-surface)] border shadow-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 scroll-mt-20 transition-all ${
          activeSection === "" || activeSection === "dashboard"
            ? "border-orange-500/30 ring-1 ring-orange-500/20"
            : "border-[var(--wl-border)]"
        }`}
      >
        <div>
          <span className="text-xs uppercase font-bold text-purple-500 tracking-wider">
            Industry Supervisor Portal
          </span>
          <h1 className="text-2xl font-extrabold text-[var(--wl-text)] mt-1">
            {user?.name || "Industry Mentor"}
          </h1>
          <p className="text-xs text-[var(--wl-text-muted)] mt-1 flex items-center gap-2">
            <span>Worksite Mentor & Evaluator</span>
            <span>|</span>
            <span>
              UID: <span className="text-purple-500 font-mono font-bold">{user?.uid || "INS-000001"}</span>
            </span>
          </p>
        </div>
        <div className="px-3.5 py-2 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-500 text-xs font-semibold flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-purple-400 animate-pulse"></span>
          Mentorship Status: ACTIVE
        </div>
      </div>

      {/* Overview Cards (Interactive Jump Links) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigateToSection("students")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              navigateToSection("students");
            }
          }}
          className="p-4 rounded-xl bg-[var(--wl-surface)] border border-[var(--wl-border)] hover:border-orange-500/40 hover:bg-[var(--wl-surface-alt)] transition-all cursor-pointer select-none"
        >
          <span className="text-[11px] text-[var(--wl-text-muted)] font-medium uppercase tracking-wider block">Assigned Mentees</span>
          <p className="text-2xl font-bold text-purple-500 mt-1">{assignedStudents.length}</p>
          <span className="text-[10px] text-[var(--wl-text-subtle)] mt-1 block">Active industry interns</span>
        </div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigateToSection("hours")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              navigateToSection("hours");
            }
          }}
          className="p-4 rounded-xl bg-[var(--wl-surface)] border border-[var(--wl-border)] hover:border-orange-500/40 hover:bg-[var(--wl-surface-alt)] transition-all cursor-pointer select-none"
        >
          <span className="text-[11px] text-[var(--wl-text-muted)] font-medium uppercase tracking-wider block">Pending Hour Approvals</span>
          <p className="text-2xl font-bold text-orange-400 mt-1">{stats.pendingHourLogs}</p>
          <span className="text-[10px] text-[var(--wl-text-subtle)] mt-1 block">Awaiting biometric/worksite sign-off</span>
        </div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => navigateToSection("evaluations")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              navigateToSection("evaluations");
            }
          }}
          className="p-4 rounded-xl bg-[var(--wl-surface)] border border-[var(--wl-border)] hover:border-orange-500/40 hover:bg-[var(--wl-surface-alt)] transition-all cursor-pointer select-none"
        >
          <span className="text-[11px] text-[var(--wl-text-muted)] font-medium uppercase tracking-wider block">Completed Evaluations</span>
          <p className="text-2xl font-bold text-emerald-500 mt-1">{stats.completedEvaluations}</p>
          <span className="text-[10px] text-[var(--wl-text-subtle)] mt-1 block">Workplace rubrics recorded</span>
        </div>
      </div>

      {/* Assigned Students Section */}
      <div
        id="students"
        className={`p-6 rounded-2xl border transition-colors duration-200 scroll-mt-20 ${
          activeSection === "students"
            ? "bg-[var(--wl-surface)] border-orange-500/30 shadow-orange-900/10 shadow-lg"
            : "bg-[var(--wl-surface)] border-[var(--wl-border)]"
        }`}
      >
        <div className="flex justify-between items-center mb-4">
          <div>
            <h2 className="text-base font-bold text-[var(--wl-text)] mb-0.5">Assigned Industry Mentees</h2>
            <p className="text-xs text-[var(--wl-text-muted)]">Students completing accredited industrial training under your mentorship</p>
          </div>
          <span className="text-xs font-mono text-[var(--wl-text-muted)]">{assignedStudents.length} Students</span>
        </div>

        {loading ? (
          <div className="py-8 text-center text-[var(--wl-text-muted)] text-xs">Loading mentees...</div>
        ) : assignedStudents.length === 0 ? (
          <div className="p-8 text-center border border-dashed border-[var(--wl-border)] rounded-xl text-xs text-[var(--wl-text-muted)]">
            <p className="font-semibold text-[var(--wl-text-secondary)]">No active students currently assigned.</p>
            <p className="text-[11px] mt-1 text-[var(--wl-text-subtle)]">Mentees will appear here once tripartite agreements are initiated.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--wl-border)] text-[var(--wl-text-muted)] uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-3">Student Name</th>
                  <th className="py-3 px-3">University ID</th>
                  <th className="py-3 px-3">Agreement / Role</th>
                  <th className="py-3 px-3">Placement Status</th>
                  <th className="py-3 px-3">Evaluation</th>
                  <th className="py-3 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#262e38]">
                {assignedStudents.map(({ student, agreement, status }) => {
                  const existingEval = agreement?._id ? evaluationByAgreementId.get(String(agreement._id)) : null;
                  return (
                    <tr key={student._id} className="hover:bg-[var(--wl-surface-alt)] transition-colors">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[var(--wl-text)]">{student.name}</div>
                        <div className="text-[var(--wl-text-muted)] text-[11px]">{student.email}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[var(--wl-text-secondary)]">
                        {student.studentId || student.universityId || "N/A"}
                      </td>
                      <td className="py-3 px-3 text-[var(--wl-text-secondary)]">
                        {agreement?.offerId?.opportunityId?.title || agreement?.templateVersion || "Industrial Training"}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                          {status || "ACTIVE"}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {existingEval && ["SUBMITTED", "COMPLETED"].includes(existingEval.status) ? (
                          <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-400 border border-purple-500/30">
                            Submitted ({existingEval.score}/100)
                          </span>
                        ) : (
                          <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            Pending
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (agreement?._id) {
                              setEvalForm((prev) => ({ ...prev, agreementId: agreement._id }));
                            }
                            setEvalFeedback(null);
                            navigateToSection("evaluations");
                          }}
                          className="inline-flex items-center justify-center whitespace-nowrap px-2.5 py-1 text-[11px] font-semibold bg-purple-500/15 hover:bg-purple-500/25 text-purple-400 border border-purple-500/30 rounded-lg transition-colors cursor-pointer"
                        >
                          {existingEval && ["SUBMITTED", "COMPLETED"].includes(existingEval.status)
                            ? "View Evaluation"
                            : "Evaluate"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Hour Verification Section */}
      <div
        id="hours"
        className={`p-6 rounded-2xl border transition-colors duration-200 scroll-mt-20 ${
          activeSection === "hours"
            ? "bg-[var(--wl-surface)] border-orange-500/30 shadow-orange-900/10 shadow-lg"
            : "bg-[var(--wl-surface)] border-[var(--wl-border)]"
        }`}
      >
        <div className="flex justify-between items-center mb-4">
          <div>
            <h2 className="text-base font-bold text-[var(--wl-text)] mb-0.5">Verify Student Work Hours & Attendance</h2>
            <p className="text-xs text-[var(--wl-text-muted)]">Review submitted student logs and validate industrial training hours</p>
          </div>
          <span className="text-xs font-mono text-[var(--wl-text-muted)]">{pendingHours.length} Pending</span>
        </div>

        {loading ? (
          <div className="py-8 text-center text-[var(--wl-text-muted)] text-xs">Loading logs...</div>
        ) : pendingHours.length === 0 ? (
          <div className="p-8 text-center border border-dashed border-[var(--wl-border)] rounded-xl text-xs text-[var(--wl-text-muted)]">
            <p className="font-semibold text-[var(--wl-text-secondary)]">All student hours are currently verified.</p>
            <p className="text-[11px] mt-1 text-[var(--wl-text-subtle)]">New logs will appear here when students record shifts.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {pendingHours.map((log) => (
              <div key={log._id} className="bg-[var(--wl-recessed)] border border-[var(--wl-border)] rounded-xl p-4 text-xs space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--wl-border)] pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[var(--wl-text)]">{log.studentId?.name || "Student"}</span>
                    <span className="text-[var(--wl-text-muted)] font-mono text-[11px]">
                      ({log.studentId?.registrationNumber || log.studentId?.studentId || log.studentId?.universityId || "N/A"})
                    </span>
                    {log.isTest && (
                      <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30 uppercase tracking-wider inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
                        QA Test Data
                      </span>
                    )}
                  </div>
                  <div className="text-[var(--wl-text-secondary)] font-semibold whitespace-nowrap">
                    {new Date(log.date).toLocaleDateString()} — <span className="text-orange-400">{log.hours} Hours</span>
                  </div>
                </div>

                {/* Context Row: Employer, Role, Dept, Submitted */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--wl-text-muted)] py-0.5">
                  {log.agreementId?.employerId && (
                    <span className="flex items-center gap-1 text-[var(--wl-text-secondary)]">
                      <span className="text-[var(--wl-text-subtle)]">Employer:</span>
                      <span className="font-medium text-[var(--wl-text)]">{log.agreementId.employerId.organisationName || log.agreementId.employerId.companyName || log.agreementId.employerId.name}</span>
                    </span>
                  )}
                  {log.agreementId?.offerId?.opportunityId?.title && (
                    <span className="flex items-center gap-1 text-[var(--wl-text-secondary)]">
                      <span className="text-[var(--wl-text-subtle)]">Role:</span>
                      <span className="font-medium text-orange-300">{log.agreementId.offerId.opportunityId.title}</span>
                    </span>
                  )}
                  {log.studentId?.department && (
                    <span className="flex items-center gap-1 text-[var(--wl-text-muted)]">
                      <span className="text-[var(--wl-text-subtle)]">Dept:</span>
                      <span>{log.studentId.department}</span>
                    </span>
                  )}
                  {log.submittedAt && (
                    <span className="flex items-center gap-1 text-[var(--wl-text-muted)] text-[10px]">
                      <span className="text-[var(--wl-text-subtle)]">Submitted:</span>
                      <span>{new Date(log.submittedAt).toLocaleDateString()} at {new Date(log.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </span>
                  )}
                </div>

                {/* Previous Rejection Callout */}
                {log.isResubmitted && log.previousRejection && (
                  <div className="bg-rose-500/15 border border-rose-500/30 rounded-lg p-2.5 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-1 text-rose-500 font-semibold">
                      <span className="flex items-center gap-1">
                        <svg className="w-3.5 h-3.5 text-rose-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        Previously Rejected & Resubmitted
                      </span>
                      <span className="text-[10px] text-[var(--wl-text-muted)] font-normal">
                        {new Date(log.previousRejection.verifiedAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-[var(--wl-text-secondary)] italic pl-4">
                      &ldquo;{log.previousRejection.remarks || "No rejection remarks recorded."}&rdquo;
                    </p>
                  </div>
                )}

                <p className="text-[var(--wl-text-muted)] text-xs break-words">{log.description || "Routine tasks"}</p>

                <div className="flex flex-col sm:flex-row gap-2 pt-2 items-center">
                  <input
                    type="text"
                    placeholder="Feedback / Verification remark..."
                    value={remarks[log._id] || ""}
                    onChange={(e) => setRemarks((prev) => ({ ...prev, [log._id]: e.target.value }))}
                    className="flex-1 px-3 py-1.5 bg-[var(--wl-surface)] border border-[var(--wl-border)] rounded-lg text-xs text-[var(--wl-text-secondary)]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={verifyingId === log._id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleVerify(log._id, "APPROVED");
                      }}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={verifyingId === log._id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleVerify(log._id, "REJECTED");
                      }}
                      className="px-3 py-1.5 bg-rose-700 hover:bg-rose-600 text-white font-bold rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Performance Evaluations Section */}
      <div
        id="evaluations"
        className={`p-6 rounded-2xl border transition-colors duration-200 scroll-mt-20 ${
          activeSection === "evaluations"
            ? "bg-[var(--wl-surface)] border-orange-500/30 shadow-orange-900/10 shadow-lg"
            : "bg-[var(--wl-surface)] border-[var(--wl-border)]"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-bold text-[var(--wl-text)] mb-1">Student Performance Evaluation</h2>
            <p className="text-xs text-[var(--wl-text-muted)]">Record official workplace rubric scores for academic credit validation</p>
          </div>
          {submittedEvaluations.length > 0 && (
            <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 self-start sm:self-auto">
              {submittedEvaluations.length} Submitted
            </span>
          )}
        </div>

        {evalFeedback && (
          <div
            className={`mb-4 p-3.5 rounded-xl border flex justify-between items-center text-xs ${
              evalFeedback.type === "error"
                ? "bg-rose-500/15 border-rose-500/30 text-rose-400"
                : "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
            }`}
          >
            <span>{evalFeedback.text}</span>
            <button
              type="button"
              onClick={() => setEvalFeedback(null)}
              className="uppercase font-bold ml-3 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="bg-[var(--wl-recessed)] border border-[var(--wl-border)] rounded-xl p-5 text-xs space-y-4">
          <div>
            <label className="block uppercase font-bold text-[var(--wl-text-muted)] tracking-wider mb-1.5">
              Agreement / Student Mentee *
            </label>
            {agreements.length > 0 ? (
              <select
                required
                value={evalForm.agreementId}
                onChange={(e) => {
                  setEvalForm((prev) => ({ ...prev, agreementId: e.target.value }));
                  setEvalFeedback(null);
                }}
                className="w-full px-3 py-2 bg-[var(--wl-surface)] border border-[var(--wl-border)] rounded-lg text-[var(--wl-text)] focus:outline-none focus:border-purple-500"
              >
                <option value="">Select student placement agreement</option>
                {agreements.map((a) => {
                  const ev = evaluationByAgreementId.get(String(a._id));
                  const submittedSuffix = ev && ["SUBMITTED", "COMPLETED"].includes(ev.status)
                    ? ` [Submitted — ${ev.score}/100]`
                    : "";
                  return (
                    <option key={a._id} value={a._id}>
                      {a.studentId?.name || "Student"} — {a.offerId?.opportunityId?.title || "Internship"} ({a._id.slice(-6)}){submittedSuffix}
                    </option>
                  );
                })}
              </select>
            ) : (
              <input
                type="text"
                required
                placeholder="Enter Agreement ID"
                value={evalForm.agreementId}
                onChange={(e) => {
                  setEvalForm((prev) => ({ ...prev, agreementId: e.target.value }));
                  setEvalFeedback(null);
                }}
                className="w-full px-3 py-2 bg-[var(--wl-surface)] border border-[var(--wl-border)] rounded-lg text-[var(--wl-text)]"
              />
            )}
          </div>

          {selectedEvaluation ? (
            <div className="rounded-xl bg-[var(--wl-surface)] border border-emerald-500/30 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--wl-border)] pb-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                    Evaluation {selectedEvaluation.status}
                  </span>
                  <h3 className="text-sm font-bold text-[var(--wl-text)] mt-1.5">
                    {selectedEvaluation.studentId?.name || "Student"}{" "}
                    {selectedEvaluation.agreementId?.employerId?.organisationName
                      ? `— ${selectedEvaluation.agreementId.employerId.organisationName}`
                      : ""}
                  </h3>
                  {selectedEvaluation.rubricId?.name && (
                    <p className="text-[11px] text-[var(--wl-text-muted)] mt-0.5">
                      Rubric: {selectedEvaluation.rubricId.name}
                    </p>
                  )}
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <div className="text-2xl font-extrabold text-emerald-500">
                    {selectedEvaluation.score} <span className="text-xs font-normal text-[var(--wl-text-muted)]">/ 100</span>
                  </div>
                  <div className="text-[10px] text-[var(--wl-text-subtle)]">
                    Submitted{" "}
                    {selectedEvaluation.createdAt
                      ? new Date(selectedEvaluation.createdAt).toLocaleString()
                      : "recently"}
                  </div>
                </div>
              </div>

              <div>
                <span className="block text-[10px] uppercase font-bold text-[var(--wl-text-muted)] tracking-wider mb-1">
                  Mentor Feedback & Assessment
                </span>
                <p className="p-3 rounded-lg bg-[var(--wl-recessed)] border border-[var(--wl-border)] text-[var(--wl-text-secondary)] italic">
                  {selectedEvaluation.remarks ? `“${selectedEvaluation.remarks}”` : "No written feedback provided."}
                </p>
              </div>

              <p className="text-[11px] text-[var(--wl-text-muted)]">
                This workplace evaluation has been saved and locked against accidental duplicate submission.
              </p>
            </div>
          ) : (
            <form onSubmit={handleEvalSubmit} className="space-y-4">
              <div>
                <label className="block uppercase font-bold text-[var(--wl-text-muted)] tracking-wider mb-1.5">
                  Performance Score (0 - 100) *
                </label>
                <input
                  type="number"
                  required
                  min="0"
                  max="100"
                  disabled={isSubmittingEval}
                  value={evalForm.score}
                  onChange={(e) => setEvalForm((prev) => ({ ...prev, score: e.target.value }))}
                  className="w-full sm:w-64 px-3 py-2 bg-[var(--wl-surface)] border border-[var(--wl-border)] rounded-lg text-[var(--wl-text)] disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block uppercase font-bold text-[var(--wl-text-muted)] tracking-wider mb-1.5">
                  Mentor Evaluation Feedback & Assessment
                </label>
                <textarea
                  rows={3}
                  disabled={isSubmittingEval}
                  placeholder="Detail technical competence, attendance diligence, problem solving, and workplace conduct..."
                  value={evalForm.remarks}
                  onChange={(e) => setEvalForm((prev) => ({ ...prev, remarks: e.target.value }))}
                  className="w-full px-3.5 py-2 bg-[var(--wl-surface)] border border-[var(--wl-border)] rounded-lg text-[var(--wl-text)] disabled:opacity-60"
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={isSubmittingEval || !evalForm.agreementId}
                  className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingEval ? "Saving Evaluation..." : "Submit Performance Evaluation"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
