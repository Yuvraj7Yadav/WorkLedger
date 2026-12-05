"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import heroDarkImg from "../public/landing-hero-illustration.png";
import heroLightImg from "../public/landing-hero-illustration-light.png";
import ThemeToggle from "./components/ThemeToggle";
import WorkLedgerLogo from "./components/WorkLedgerLogo";
import {
  ArrowRight,
  Award,
  BarChart3,
  Building2,
  FileText,
  GraduationCap,
  Landmark,
  Menu,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";

/* -------------------------------------------------------------------------- */
/*  CONTENT                                                                   */
/* -------------------------------------------------------------------------- */
const NAV_LINKS = [
  { label: "How It Works", href: "#how-it-works" },
  { label: "Credit Mapping", href: "#credit-mapping" },
  { label: "Platform", href: "#platform" },
  { label: "Portals", href: "#portals" },
];

const TECH_STACK = [
  {
    name: "React",
    icon: (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1">
        <ellipse cx="12" cy="12" rx="10.5" ry="4.2" />
        <ellipse cx="12" cy="12" rx="10.5" ry="4.2" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="10.5" ry="4.2" transform="rotate(120 12 12)" />
        <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  {
    name: "Next.js",
    icon: (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.2">
        <circle cx="12" cy="12" r="10.5" />
        <path d="M8.4 16.6V7.4l7.2 9.2V7.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    name: "Node",
    icon: (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M12 2.4 21 7.4v9.2L12 21.6 3 16.6V7.4z" strokeLinejoin="round" />
        <path d="M12 2.4v19.2M21 7.4 12 12.4 3 7.4" opacity="0.35" />
      </svg>
    ),
  },
  {
    name: "MongoDB",
    icon: (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M12 2.2c3.4 4 5 6.9 5 10a5 5 0 0 1-10 0c0-3.1 1.6-6 5-10z" strokeLinejoin="round" />
        <path d="M12 2.2v19.6" />
      </svg>
    ),
  },
  {
    name: "Tailwind",
    icon: (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 10.5c1.5-4 4.5-5.5 7.5-4 1.4.7 2 1.8 3 2.5 1.4 1 3 .9 4.5-1.5" />
        <path d="M3 17.5c1.5-4 4.5-5.5 7.5-4 1.4.7 2 1.8 3 2.5 1.4 1 3 .9 4.5-1.5" />
      </svg>
    ),
  },
  {
    name: "JS",
    icon: (
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor">
        <rect x="2.5" y="2.5" width="19" height="19" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <text x="12" y="16.4" textAnchor="middle" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">
          JS
        </text>
      </svg>
    ),
  },
];

const STAGES = [
  { stage: "Stage 1", title: "Student Logs Hours", note: "Daily shift narrative" },
  { stage: "Stage 2", title: "Supervisor Verifies", note: "2-Tap confirmation" },
  { stage: "Stage 3", title: "System Computes", note: "NEP Tiers · 60h min = 2 Cr" },
  {
    stage: "Stage 4",
    title: "Faculty Approves",
    note: "Official grade lock · Required",
    pendingApproval: true,
  },
];

const CREDIT_TICKS = [
  { hours: 0, label: "0h (Start)", short: "0h" },
  { hours: 60, label: "60h (2 Credits)", short: "60h" },
  { hours: 120, label: "120h (4 Credits)", short: "120h" },
  { hours: 240, label: "240h (8 Credits)", short: "240h" },
  { hours: 360, label: "360h (12 Credits)", short: "360h" },
];

const NEP_CREDIT_TIERS = [
  { minHours: 60, credits: 2 },
  { minHours: 120, credits: 4 },
  { minHours: 240, credits: 8 },
  { minHours: 360, credits: 12 },
];

const PROCESS_CARDS = [
  {
    number: "01",
    icon: FileText,
    title: (
      <>
        Automated Agreement <span className="text-[#FF7900]">Generation</span>
      </>
    ),
  },
  {
    number: "02",
    icon: ShieldCheck,
    title: (
      <>
        Digital Signatures <span className="text-[#FF7900]">&amp; Approvals</span>
      </>
    ),
  },
  {
    number: "03",
    icon: Award,
    title: (
      <>
        <span className="text-[#FF7900]">Certificates</span> &amp; Report Generation
      </>
    ),
  },
];

const STAKEHOLDERS = [
  { name: "Students", note: "Logs & Goals", icon: GraduationCap },
  { name: "Employers", note: "Talent Pipeline", icon: Building2 },
  { name: "Supervisors", note: "Quick Audits", icon: Users },
  { name: "Faculty", note: "Rubrics & Grading", icon: Landmark },
  { name: "Institutions", note: "Compliance", icon: ShieldCheck },
];

const ROLES = [
  {
    role: "STUDENT",
    title: "Student Portal",
    desc: "Track shift hours, log internship daily activities, view supervisor verifications, and monitor academic credit progress.",
    href: "/student",
  },
  {
    role: "EMPLOYER",
    title: "Employer Portal",
    desc: "Post internship opportunities, manage applications, issue offers, and monitor student interns.",
    href: "/employer",
  },
  {
    role: "SUPERVISOR",
    title: "Industry Supervisor",
    desc: "Review daily shift logs, evaluate student competencies, verify attendance, and sign weekly timesheets.",
    href: "/supervisor",
  },
  {
    role: "FACULTY",
    title: "Faculty Mentor",
    desc: "Academic oversight, review workplace logs, verify course credit alignments, and grant final credit recommendations.",
    href: "/faculty",
  },
  {
    role: "COORDINATOR",
    title: "Internship Coordinator",
    desc: "Manage tripartite agreements, coordinate institutional partner programs, and monitor compliance.",
    href: "/coordinator",
  },
  {
    role: "ADMIN",
    title: "Institutional Admin",
    desc: "System configuration, user management, audit logging, and institution-wide analytics and reporting.",
    href: "/admin",
  },
];

export default function Home() {
  // Mobile navigation drawer toggle
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Interactive Credit Mapping Sandbox State
  const [creditHours, setCreditHours] = useState(120);

  // Derived credit values matching backend NEP 2020 credit tiers (min 60h = 2 Credits)
  const activeTier =
    [...NEP_CREDIT_TIERS].reverse().find((tier) => creditHours >= tier.minHours) || null;
  const computedCredits = activeTier ? activeTier.credits : 0;
  const nextTier = NEP_CREDIT_TIERS.find((tier) => tier.minHours > creditHours) || null;
  const hoursToNextCredit = nextTier ? nextTier.minHours - creditHours : 0;

  return (
    <div className="wl-theme-root min-h-screen bg-[var(--wl-bg)] text-[var(--wl-text)] font-[Inter_Tight,ui-sans-serif,system-ui,sans-serif] flex flex-col antialiased">
      {/* ========================================================================= */}
      {/* NAVIGATION BAR                                                            */}
      {/* ========================================================================= */}
      <header
        id="top"
        className="sticky top-0 z-40 bg-[var(--wl-header)] backdrop-blur-md border-b border-[var(--wl-border)]"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          {/* Left: WorkLedger Logo */}
          <WorkLedgerLogo variant="full" size="lg" showSubtitle={false} showTagline={true} href="/" />

          {/* Center Navigation Links (Desktop) */}
          <nav className="hidden lg:flex items-center gap-8 text-sm font-medium text-[var(--wl-text-secondary)]">
            {NAV_LINKS.map((link) => (
              <a key={link.label} href={link.href} className="hover:text-[var(--wl-text)] transition-colors">
                {link.label}
              </a>
            ))}
          </nav>

          {/* Right Action Buttons */}
          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />

            <div className="hidden sm:flex items-center gap-3">
              <Link
                href="/login"
                className="text-sm font-semibold text-[var(--wl-text-secondary)] hover:text-[var(--wl-text)] px-3 py-2 rounded-lg hover:bg-[var(--wl-surface-alt)] transition-colors"
              >
                Login
              </Link>
              <Link
                href="/signup"
                className="text-sm font-semibold bg-[#FF7900] hover:bg-[#FF8C24] text-white px-5 py-2.5 rounded-xl shadow-sm transition-all hover:shadow-[#FF7900]/20 hover:scale-[1.01] active:scale-[0.99]"
              >
                Sign Up
              </Link>
            </div>

            {/* Mobile Hamburger Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden p-2 rounded-lg text-[var(--wl-text-secondary)] hover:text-[var(--wl-text)] hover:bg-[var(--wl-surface-alt)] transition-colors"
              aria-label="Toggle Navigation Menu"
            >
              {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[var(--wl-border)] bg-[var(--wl-surface)] px-4 pt-4 pb-6 space-y-2">
            {NAV_LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2 text-base font-medium text-[var(--wl-text-secondary)] hover:text-[var(--wl-text)] hover:bg-[var(--wl-surface-alt)] rounded-lg"
              >
                {link.label}
              </a>
            ))}
            <div className="pt-3 border-t border-[var(--wl-border)] flex flex-col gap-2 sm:hidden">
              <Link
                href="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center py-2.5 text-sm font-semibold text-[var(--wl-text)] bg-[var(--wl-surface-alt)] hover:opacity-90 rounded-xl"
              >
                Login
              </Link>
              <Link
                href="/signup"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center py-2.5 text-sm font-semibold bg-[#FF7900] hover:bg-[#FF8C24] text-white rounded-xl"
              >
                Sign Up
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* ========================================================================= */}
      {/* HERO                                                                      */}
      {/* ========================================================================= */}
      <section className="relative overflow-hidden border-b border-[var(--wl-border)]">
        {/* Giant WORK wordmark behind the headline */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute left-[8%] top-[15%] hidden lg:block z-0 origin-left scale-x-[1.45]"
        >
          <span className="block font-[Anton] text-[10.5rem] xl:text-[11.5rem] leading-[0.9] tracking-[-0.04em] text-[#FF7900]">
            WORK
          </span>
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-4 items-center lg:min-h-[560px]">
            {/* Headline */}
            <div className="lg:col-span-6 relative z-20 pt-14 sm:pt-16 lg:pt-20 lg:pb-20">
              <h1 className="text-[2.75rem] leading-[1.03] sm:text-6xl lg:text-[4.4rem] font-semibold tracking-[-0.02em] text-[var(--wl-hero-text)]">
                Experience
                <br />
                Turned Into
                <br />
                Academic Credit.
              </h1>

              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  href="/signup"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#FF7900] hover:bg-[#FF8C24] text-white text-sm font-semibold shadow-lg shadow-[#FF7900]/20 transition-all hover:scale-[1.01] active:scale-[0.99]"
                >
                  <span>Sign Up</span>
                  <ArrowRight size={16} />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--wl-surface-alt)] hover:bg-[var(--wl-border)] border border-[var(--wl-border)] text-[var(--wl-text)] text-sm font-semibold transition"
                >
                  <span>Sign In</span>
                </Link>
              </div>
            </div>

            {/* Illustration (Dark night theme / Light daytime theme) */}
            <div className="lg:col-span-6 relative z-10 py-4 lg:py-6 grid items-center">
              <Image
                src={heroDarkImg}
                alt="A student logging verified internship hours from home at night"
                width={874}
                height={558}
                className="theme-fade-dark col-start-1 row-start-1 w-full max-w-[600px] ml-auto h-auto object-contain"
                loading="eager"
                decoding="sync"
                priority
              />
              <Image
                src={heroLightImg}
                alt="A student logging verified internship hours from home in warm daylight"
                width={512}
                height={328}
                className="theme-fade-light col-start-1 row-start-1 w-full max-w-[600px] ml-auto h-auto object-contain"
                loading="eager"
                decoding="sync"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* TECH STACK STRIP                                                          */}
      {/* ========================================================================= */}
      <section className="bg-[var(--wl-band)] border-b border-[var(--wl-border)] py-8 sm:py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <p className="text-center text-[10px] font-mono uppercase tracking-[0.28em] text-[var(--wl-text-muted)]">
            {"//"} Powered by the modern web tech stack
          </p>

          <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-y-5 gap-x-6 items-center justify-items-center max-w-5xl mx-auto">
            {TECH_STACK.map((tech) => (
              <div key={tech.name} className="flex items-center justify-center gap-2.5 text-[var(--wl-text)]">
                {tech.icon}
                <span className="text-[11px] font-mono uppercase tracking-[0.18em] text-[var(--wl-text-muted)] font-semibold">
                  {tech.name}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* "WHAT'S ON THE LEDGER" + CREDIT ENGINE                                    */}
      {/* ========================================================================= */}
      <section id="how-it-works" className="bg-[var(--wl-bg)] py-14 sm:py-20 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-10 sm:mb-12">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[var(--wl-border)] bg-[var(--wl-surface)] mb-4">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF7900]" />
              <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-[var(--wl-text-muted)] font-semibold">
                Workflow Architecture
              </span>
            </div>

            <h2 className="font-[Anton] uppercase leading-[0.98] tracking-[0.01em] text-4xl sm:text-6xl lg:text-[4.25rem] xl:text-[5rem] text-[#FF7900]">
              <span className="block">What&apos;s on</span>
              <span className="block">The Ledger</span>
            </h2>
          </div>

          {/* Stage cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {STAGES.map((stage) => (
              <div
                key={stage.stage}
                className="rounded-2xl p-5 text-center transition-colors shadow-xs flex flex-col items-center justify-center border border-[var(--wl-border)] bg-[var(--wl-surface)]"
              >
                <p className="flex items-center justify-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.18em] text-[var(--wl-text-muted)]">
                  {"//"} {stage.stage}
                </p>
                <h3 className="mt-2.5 text-sm sm:text-[15px] font-semibold text-[var(--wl-text)]">
                  {stage.title}
                </h3>
                <p className="mt-1 text-[11px] text-[var(--wl-text-muted)]">{stage.note}</p>
                {stage.pendingApproval && (
                  <p className="mt-1.5 inline-flex items-center justify-center gap-1.5 text-[11px] text-[var(--wl-text-muted)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--wl-text-muted)]" />
                    Pending Approval
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Simulator */}
          <div
            id="simulator"
            className="mt-4 rounded-2xl border border-[#FF7900]/45 bg-[var(--wl-surface)] p-5 sm:p-7 shadow-xs scroll-mt-28"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <p className="flex items-center gap-2 text-[9px] sm:text-[10px] font-mono uppercase tracking-[0.26em] text-[var(--wl-accent-text)] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#FF7900]" />
                  Simulate verified working hours
                </p>
                <p className="mt-2 text-[11px] sm:text-xs text-[var(--wl-text-muted)]">
                  Drag slider to calculate eligible credits under NEP 2020 tiers (60h min = 2 Credits)
                </p>
              </div>

              <p className="font-[Anton] text-3xl sm:text-4xl text-[#FF7900] leading-none text-right">
                {creditHours} Verified Hours
              </p>
            </div>

            <div className="mt-7">
              <div className="relative h-1.5 w-full rounded-full bg-[var(--wl-track)]">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-[#FF7900]"
                  style={{ width: `${(creditHours / 360) * 100}%` }}
                />
                <input
                  type="range"
                  min="0"
                  max="360"
                  step="1"
                  value={creditHours}
                  onChange={(e) => setCreditHours(Number(e.target.value))}
                  aria-label="Verified working hours"
                  className="absolute inset-0 h-1.5 w-full cursor-pointer appearance-none bg-transparent outline-none
                    [&::-webkit-slider-runnable-track]:bg-transparent
                    [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-[18px] [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#FF7900] [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-[var(--wl-thumb-border)] [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_#FF7900,0_0_18px_rgba(255,121,0,0.5)]
                    [&::-moz-range-thumb]:h-[18px] [&::-moz-range-thumb]:w-[18px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#FF7900] [&::-moz-range-thumb]:border-[3px] [&::-moz-range-thumb]:border-[var(--wl-thumb-border)]
                    [&::-moz-range-track]:bg-transparent"
                />
              </div>

              <div className="relative mt-3.5 h-5 w-full text-[10px] sm:text-[11px] text-[var(--wl-text-muted)]">
                {CREDIT_TICKS.map((tick) => {
                  const pct = Number(((tick.hours / 360) * 100).toFixed(2));
                  const alignClass =
                    tick.hours === 0
                      ? "translate-x-0 text-left"
                      : tick.hours === 360
                      ? "-translate-x-full text-right"
                      : "-translate-x-1/2 text-center";
                  return (
                    <button
                      key={tick.hours}
                      type="button"
                      onClick={() => setCreditHours(tick.hours)}
                      style={{ left: `${pct}%` }}
                      className={`absolute top-0 whitespace-nowrap transition-colors cursor-pointer ${alignClass} ${
                        creditHours === tick.hours
                          ? "text-[var(--wl-accent-text)] font-semibold"
                          : "hover:text-[var(--wl-text)]"
                      }`}
                    >
                      <span className="hidden lg:inline">{tick.label}</span>
                      <span className="lg:hidden">{tick.short}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Derived result cards */}
          <div id="governance" className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3.5 scroll-mt-28">
            <div className="rounded-2xl border border-[var(--wl-border)] bg-[var(--wl-surface)] p-5 sm:p-6 shadow-xs">
              <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-[var(--wl-text-muted)]">
                Computed Academic Credits
              </p>
              <p className="mt-2 text-3xl sm:text-4xl font-bold text-[var(--wl-text)]">
                {computedCredits} {computedCredits === 1 ? "Credit" : "Credits"}
              </p>
              <p className="mt-1.5 text-[10px] font-mono text-[var(--wl-text-subtle)]">
                Policy: NEP Tiers (60h=2, 120h=4, 240h=8, 360h=12)
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--wl-border)] bg-[var(--wl-surface)] p-5 sm:p-6 shadow-xs">
              <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-[var(--wl-text-muted)]">
                Hours to Next Tier
              </p>
              <p className="mt-2 text-3xl sm:text-4xl font-bold text-[var(--wl-text)]">
                {hoursToNextCredit} Hours
              </p>
              <p className="mt-1.5 text-[10px] font-mono text-[var(--wl-text-subtle)]">
                {nextTier
                  ? `Until ${nextTier.credits} Credits (${nextTier.minHours}h tier)`
                  : "Maximum NEP tier (12 Credits) reached"}
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--wl-border)] bg-[var(--wl-surface)] p-5 sm:p-6 shadow-xs">
              <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-[var(--wl-text-muted)]">
                Governance Status
              </p>
              <p className="mt-2 flex items-center gap-2 text-sm sm:text-base font-semibold text-[var(--wl-accent-text)]">
                <ShieldCheck size={17} className="shrink-0 text-[#FF7900]" />
                Faculty Approval Gate Required
              </p>
              <p className="mt-2 text-[10px] font-mono text-[var(--wl-text-subtle)] leading-relaxed">
                Never automatically awarded without sign-off
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* DOCUMENTATION & PROCESS                                                   */}
      {/* ========================================================================= */}
      <section id="credit-mapping" className="bg-[var(--wl-band)] border-t border-[var(--wl-border)] py-14 sm:py-20 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-10 sm:mb-12">
            <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full border border-[var(--wl-border)] bg-[var(--wl-surface)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF7900]" />
              <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-[var(--wl-text-muted)] font-semibold">
                Documentation &amp; Process
              </span>
            </div>

            <h2 className="mt-4 font-[Anton] uppercase leading-[1.02] tracking-[0.01em] text-3xl sm:text-5xl lg:text-[3.75rem] xl:text-[4.25rem] text-[#FF7900]">
              <span className="block">From Paperwork</span>
              <span className="block">To Academic Credentialing.</span>
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {PROCESS_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.number}
                  className="flex flex-col justify-between min-h-[190px] sm:min-h-[220px] lg:min-h-[240px] rounded-2xl border border-[var(--wl-border)] bg-[var(--wl-surface)] p-6 hover:border-[#FF7900]/50 shadow-xs transition-colors"
                >
                  <div className="flex items-start justify-between">
                    <span className="text-base font-mono text-[var(--wl-text-muted)] font-semibold">
                      {"//"} {card.number}
                    </span>
                    <span className="w-12 h-12 rounded-xl border border-[var(--wl-border)] bg-[var(--wl-icon-box)] text-[#FF7900] flex items-center justify-center">
                      <Icon size={24} strokeWidth={1.5} />
                    </span>
                  </div>

                  <h3 className="mt-6 text-xl sm:text-2xl lg:text-[1.75rem] font-bold leading-[1.15] text-[var(--wl-text)]">
                    {card.title}
                  </h3>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* BUILT FOR EVERYONE + HOURS THAT COUNT                                     */}
      {/* ========================================================================= */}
      <section id="about" className="bg-[var(--wl-bg)] border-t border-[var(--wl-border)] py-14 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* One platform */}
            <div
              id="platform"
              className="rounded-2xl border border-[var(--wl-border)] bg-[var(--wl-surface)] p-6 sm:p-8 shadow-xs scroll-mt-24"
            >
              <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full border border-[var(--wl-border)] bg-[var(--wl-surface-alt)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF7900]" />
                <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-[var(--wl-text-muted)] font-semibold">
                  One Platform
                </span>
              </div>

              <h2 className="mt-5 text-3xl sm:text-[2.75rem] font-bold leading-[1.05] tracking-[-0.02em] text-[var(--wl-text)]">
                Built for{" "}
                <span className="italic font-normal text-[#FF7900] font-serif">everyone</span>
                <br />
                involved.
              </h2>

              <p className="mt-4 text-xs sm:text-sm text-[var(--wl-text-muted)] leading-relaxed max-w-md">
                Purpose-built dedicated viewports tailored for every stakeholder in the
                experiential learning loop.
              </p>

              <div className="mt-7 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {STAKEHOLDERS.map((person) => {
                  const Icon = person.icon;
                  return (
                    <div
                      key={person.name}
                      className="rounded-xl border border-[var(--wl-border)] bg-[var(--wl-surface-alt)] px-2.5 py-4 text-center hover:border-[#FF7900]/45 transition-colors"
                    >
                      <Icon size={18} strokeWidth={1.5} className="mx-auto text-[var(--wl-text)]" />
                      <p className="mt-3 text-[11px] font-semibold text-[var(--wl-text)] leading-tight">
                        {person.name}
                      </p>
                      <p className="mt-0.5 text-[10px] text-[var(--wl-text-muted)] leading-tight">
                        {person.note}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Academic credit */}
            <div className="rounded-2xl border border-[var(--wl-border)] bg-[var(--wl-surface)] p-6 sm:p-8 shadow-xs">
              <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full border border-[var(--wl-border)] bg-[var(--wl-surface-alt)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF7900]" />
                <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-[var(--wl-text-muted)] font-semibold">
                  Academic Credit
                </span>
              </div>

              <h2 className="mt-5 text-3xl sm:text-[2.75rem] font-bold leading-[1.05] tracking-[-0.02em] text-[var(--wl-text)]">
                Hours that count.
              </h2>

              <p className="mt-4 text-xs sm:text-sm text-[var(--wl-text-muted)] leading-relaxed max-w-md">
                Dynamic formula mapping field experiences directly to institutional course
                credits.
              </p>

              <div className="mt-7 rounded-xl border border-[var(--wl-border)] bg-[var(--wl-recessed)] p-5">
                <div className="flex items-baseline justify-between gap-4">
                  <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--wl-text-muted)]">
                    Logged field time
                  </p>
                  <p className="text-2xl sm:text-3xl font-bold text-[var(--wl-text)] leading-none">
                    {creditHours}h
                  </p>
                </div>

                <div className="mt-4 h-1.5 w-full rounded-full bg-[var(--wl-track)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#FF7900] transition-all duration-300"
                    style={{ width: `${(creditHours / 360) * 100}%` }}
                  />
                </div>

                <div className="mt-3 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[var(--wl-text-muted)]">
                  <span>0h (60h Min)</span>
                  <span>180h</span>
                  <span>360h (12 Cr Max)</span>
                </div>
              </div>

              <div className="mt-3 rounded-xl bg-[var(--wl-recessed)] border border-[var(--wl-border)] px-5 py-4 flex items-center justify-between gap-4">
                <p className="flex items-center gap-3 text-xs sm:text-sm text-[var(--wl-text-soft)]">
                  <BarChart3 size={18} className="text-[#FF7900]" />
                  Accredited Result:
                </p>
                <p className="flex items-baseline gap-2 text-[var(--wl-text)]">
                  <span className="text-sm text-[var(--wl-text-muted)]">=</span>
                  <span className="text-3xl sm:text-4xl font-bold text-[#FF7900] leading-none">
                    {computedCredits}
                  </span>
                  <span className="text-sm font-semibold">
                    {computedCredits === 1 ? "Credit" : "Credits"}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* ROLE PORTALS                                                              */}
      {/* ========================================================================= */}
      <section id="portals" className="bg-[var(--wl-band)] border-t border-[var(--wl-border)] py-14 sm:py-20 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FF7900]/10 border border-[#FF7900]/30 text-[#FF7900] text-xs font-semibold mb-3">
              Direct Access
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[var(--wl-text)]">Role-Based Workspaces</h2>
            <p className="text-sm text-[var(--wl-text-muted)] mt-2">
              Select your authorized workspace to proceed to your dedicated role dashboard
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {ROLES.map((item) => (
              <Link
                key={item.title}
                href={item.href}
                className="group p-5 rounded-2xl bg-[var(--wl-surface)] border border-[var(--wl-border)] hover:border-[#FF7900]/60 hover:bg-[var(--wl-surface-alt)] transition-all flex flex-col justify-between shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[var(--wl-recessed)] text-[var(--wl-text-muted)] border border-[var(--wl-border)]">
                      {item.role}
                    </span>
                    <span className="text-[#FF7900] group-hover:translate-x-1 transition-transform">
                      →
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-[var(--wl-text)] group-hover:text-[#FF7900] transition-colors mb-1.5">
                    {item.title}
                  </h3>
                  <p className="text-xs text-[var(--wl-text-muted)] leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div id="contact">
        {/* ========================================================================= */}
        {/* FOOTER                                                                    */}
        {/* ========================================================================= */}
        <footer className="bg-[var(--wl-footer)] border-t border-[var(--wl-border)] pt-14 pb-12 sm:pt-16 sm:pb-14 text-sm text-[var(--wl-text-secondary)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-10 lg:gap-12 pb-14 border-b border-[var(--wl-border-strong)]">
              {/* Col 1: Brand & Tagline */}
              <div className="space-y-4 md:col-span-2">
                <WorkLedgerLogo variant="full" size="lg" showSubtitle={false} showTagline={false} href="/" />
                <p className="font-semibold text-[var(--wl-text)] text-base sm:text-lg">
                  Verified Work • Earned Credit
                </p>
                <p className="text-sm sm:text-base text-[var(--wl-text-muted)] leading-relaxed max-w-md">
                  The institutional work-based learning management system connecting opportunities, tripartite agreements, verified hours, evaluations, academic credits, and compliance records.
                </p>
              </div>

              {/* Col 2: Platform Capabilities */}
              <div>
                <h4 className="text-sm sm:text-base font-bold text-[var(--wl-text)] uppercase tracking-wider mb-4">
                  Platform
                </h4>
                <ul className="space-y-3 text-sm sm:text-[15px]">
                  <li><a href="#platform" className="hover:text-[var(--wl-text)] transition-colors">Opportunities Registry</a></li>
                  <li><a href="#credit-mapping" className="hover:text-[var(--wl-text)] transition-colors">Applications &amp; Selection</a></li>
                  <li><a href="#credit-mapping" className="hover:text-[var(--wl-text)] transition-colors">Tripartite Agreements</a></li>
                  <li><a href="#how-it-works" className="hover:text-[var(--wl-text)] transition-colors">Hour Tracking &amp; Shift Logs</a></li>
                  <li><a href="#how-it-works" className="hover:text-[var(--wl-text)] transition-colors">Supervisor Evaluations</a></li>
                  <li><a href="#simulator" className="hover:text-[var(--wl-text)] transition-colors">Academic Credit Engine</a></li>
                </ul>
              </div>

              {/* Col 3: Solutions by Stakeholder */}
              <div>
                <h4 className="text-sm sm:text-base font-bold text-[var(--wl-text)] uppercase tracking-wider mb-4">
                  Solutions
                </h4>
                <ul className="space-y-3 text-sm sm:text-[15px]">
                  <li><Link href="/admin" className="hover:text-[var(--wl-text)] transition-colors">Universities &amp; Colleges</Link></li>
                  <li><Link href="/student" className="hover:text-[var(--wl-text)] transition-colors">Students &amp; Apprentices</Link></li>
                  <li><Link href="/faculty" className="hover:text-[var(--wl-text)] transition-colors">Faculty Supervisors</Link></li>
                  <li><Link href="/supervisor" className="hover:text-[var(--wl-text)] transition-colors">Industry Supervisors</Link></li>
                  <li><Link href="/coordinator" className="hover:text-[var(--wl-text)] transition-colors">Internship Coordinators</Link></li>
                </ul>
              </div>

              {/* Col 4: Account & Access */}
              <div>
                <h4 className="text-sm sm:text-base font-bold text-[var(--wl-text)] uppercase tracking-wider mb-4">
                  Account
                </h4>
                <ul className="space-y-3 text-sm sm:text-[15px]">
                  <li><Link href="/login" className="hover:text-[var(--wl-text)] transition-colors">Login to Portal</Link></li>
                  <li><Link href="/signup" className="hover:text-[var(--wl-text)] transition-colors">Create Account</Link></li>
                </ul>
              </div>
            </div>

            {/* Bottom Copyright Strip */}
            <div className="pt-10 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-[var(--wl-text-muted)]">
              <p>&copy; {new Date().getFullYear()} WorkLedger. All rights reserved.</p>
              <p className="flex flex-wrap items-center justify-center gap-3">
                <span>National Credit Framework (NCrF) Workflow Aligned</span>
                <span>•</span>
                <span>UGC AEDP Guidelines Support</span>
              </p>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
