import React from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Lock,
  ScanSearch,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import heroHubImg from '../assets/images/hero_findora_hub_1796878223258.jpg';
import featureMultimodalImg from '../assets/images/feature_multimodal_desk_1796878223705.jpg';
import featureHubHandoverImg from '../assets/images/feature_hub_handover_1796878224091.jpg';

export const LandingPage: React.FC = () => {
  const { signInWithGoogle, signingIn, authError, clearAuthError } = useAuth();

  return (
    <div id="top" className="min-h-screen bg-canvas text-ink">
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>

      {/* Strict 3-Zone Top Bar */}
      <header className="bg-surface/95 backdrop-blur-sm border-b border-border sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-ink whitespace-nowrap shrink-0"
          >
            FINDORA AI
          </a>

          <nav
            aria-label="Primary landing navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-muted"
          >
            <a
              href="#problem-solution"
              className="hover:text-ink transition-colors whitespace-nowrap shrink-0"
            >
              Why Findora
            </a>
            <a
              href="#how-it-works"
              className="hover:text-ink transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#capabilities"
              className="hover:text-ink transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#privacy-security"
              className="hover:text-ink transition-colors whitespace-nowrap shrink-0"
            >
              Privacy &amp; Security
            </a>
          </nav>

          <button
            type="button"
            disabled={signingIn}
            onClick={() => void signInWithGoogle()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-60 text-ink font-semibold text-sm transition-colors shadow-xs whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Signing in...' : 'Continue with Google'}
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="outline-none">
        {authError && (
          <div className="max-w-6xl mx-auto px-4 sm:px-8 pt-6">
            <div
              role="alert"
              aria-live="assertive"
              className="flex items-start justify-between gap-4 bg-error-bg border border-error/50 rounded-2xl p-4 text-sm text-error-text"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{authError}</span>
              </div>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-xs font-semibold text-ink underline whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-8 py-14 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-xs font-medium text-muted">
                AI-Powered Lost &amp; Found Detective · Verified Google Sign-In
              </p>
              <h1
                className="text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-ink leading-[1.12]"
                style={{ textWrap: 'balance' }}
              >
                Reunite lost belongings with explainable AI and blind ownership proof.
              </h1>
              <p className="text-base text-muted leading-relaxed max-w-xl">
                FINDORA AI analyzes descriptions, optional photos, locations, and timestamps to
                surface grounded candidate matches, verify owners through leak-checked questions,
                and coordinate safe handovers at staffed Recovery Hubs.
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-2">
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void signInWithGoogle()}
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-60 text-ink font-semibold text-sm transition-colors shadow-xs whitespace-nowrap"
                >
                  <span>{signingIn ? 'Opening Google Sign-In...' : 'Continue with Google'}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <a
                  href="#how-it-works"
                  className="inline-flex items-center px-5 py-3 rounded-xl bg-surface border border-border-strong hover:border-teal/70 text-ink font-medium text-sm transition-colors shadow-xs whitespace-nowrap"
                >
                  Inspect the workflow
                </a>
              </div>
              <p className="text-xs text-muted">
                No passwords to manage. Private clues stay hidden from public listings and
                claimants.
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[300px] rounded-2xl overflow-hidden border border-border bg-sidebar shadow-card">
                <img
                  src={heroHubImg}
                  alt="Modern urban recovery hub desk with organized trays and calm natural light"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Problem & Solution */}
        <section id="problem-solution" className="bg-surface border-y border-border py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-8">
            <div className="max-w-2xl mb-10">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                Why traditional lost-and-found boards fail
              </h2>
              <p className="text-sm sm:text-base text-muted mt-2 leading-relaxed">
                Unstructured spreadsheets and public forums leak identifying details to bad actors
                while burying genuine matches under inconsistent wording.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-2xl border border-border-cool bg-surface-cool/60 p-6 space-y-3">
                <h3 className="text-base font-semibold text-ink">The Problem</h3>
                <ul className="space-y-2.5 text-sm text-muted leading-relaxed">
                  <li>
                    Descriptions vary wildly (&ldquo;navy backpack&rdquo; vs &ldquo;dark blue
                    rucksack&rdquo;) and many lost reports have no photo.
                  </li>
                  <li>
                    Posting exact item details publicly lets opportunistic claimants impersonate
                    real owners.
                  </li>
                  <li>
                    Meeting strangers without verification or custody logs puts both parties at
                    risk.
                  </li>
                </ul>
              </div>

              <div className="rounded-2xl border border-sidebar bg-sidebar text-white p-6 space-y-3 shadow-card">
                <h3 className="text-base font-semibold text-teal">The FINDORA AI Solution</h3>
                <ul className="space-y-2.5 text-sm text-slate-200 leading-relaxed">
                  <li>
                    Server-side Gemini extraction normalizes category, color, brand, shape, and
                    marks from photos or text alone.
                  </li>
                  <li>
                    Every candidate match lists grounded Supporting, Conflicting, and Missing
                    evidence — never an opaque score.
                  </li>
                  <li>
                    Protected private clues drive 3 leak-checked verification questions, while
                    original reporters retain final human approval before Recovery Hub handover.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works (4 Steps) */}
        <section id="how-it-works" className="max-w-6xl mx-auto px-4 sm:px-8 py-16">
          <div className="max-w-2xl mb-10">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              How recovery works in four accountable steps
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                num: '01',
                title: 'Report Lost or Found',
                body: 'Submit description, date/time, mapped location, optional photo, and a private hidden detail kept strictly out of public listings.',
              },
              {
                num: '02',
                title: 'Explainable AI Matching',
                body: 'Gemini extracts normalized traits and scores candidates across similarity, reasoning, proximity, and time with full evidence breakdowns.',
              },
              {
                num: '03',
                title: 'Blind Ownership Verification',
                body: 'The Investigation Agent triages conflicts and generates 3 leak-checked open-ended questions. Claimants get 3 attempts before lock.',
              },
              {
                num: '04',
                title: 'Staffed Hub Handover',
                body: 'Once the reporter confirms ownership, FINDORA recommends the nearest Recovery Hub, logs staff custody, and closes only on owner confirmation.',
              },
            ].map((step) => (
              <div key={step.num} className="findora-card p-6 space-y-3">
                <span className="inline-block text-xs font-mono font-semibold text-teal-ink bg-surface-teal border border-teal/25 px-2.5 py-1 rounded-lg">
                  {step.num}
                </span>
                <h3 className="text-base font-semibold text-ink pt-1">{step.title}</h3>
                <p className="text-sm text-muted leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Features with Editorial Visuals */}
        <section
          id="capabilities"
          aria-labelledby="capabilities-heading"
          className="bg-surface border-y border-border py-16"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-8 space-y-12">
            <h2 id="capabilities-heading" className="sr-only">
              Platform Capabilities
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-5 rounded-2xl overflow-hidden border border-border shadow-card">
                <img
                  src={featureMultimodalImg}
                  alt="Everyday personal items arranged cleanly for structured visual inspection"
                  referrerPolicy="no-referrer"
                  className="w-full h-72 object-cover"
                />
              </div>
              <div className="lg:col-span-7 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <ScanSearch className="w-4 h-4 text-teal-ink" aria-hidden="true" />
                  <span>Multimodal &amp; Text-Only Matching Engine</span>
                </div>
                <h3 className="text-2xl font-bold tracking-tight text-ink">
                  Works with or without photographs
                </h3>
                <p className="text-sm sm:text-base text-muted leading-relaxed">
                  Whether a finder uploads a compressed photograph or an owner files a text-only
                  report from memory, FINDORA extracts structured attributes server-side via Gemini,
                  normalizes synonyms, filters candidates by category, radius, and time window, and
                  surfaces Supporting, Conflicting, and Missing evidence side by side.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-4 order-2 lg:order-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Building2 className="w-4 h-4 text-teal-ink" aria-hidden="true" />
                  <span>Recovery Hubs &amp; Auditable Chain of Custody</span>
                </div>
                <h3 className="text-2xl font-bold tracking-tight text-ink">
                  Safe physical handovers with verified custody milestones
                </h3>
                <p className="text-sm sm:text-base text-muted leading-relaxed">
                  After human claim approval, FINDORA calculates the nearest active Recovery Hub,
                  coordinates a scheduled handover slot, exposes instructions exclusively to
                  authorized participants, lets Hub Staff confirm receipt and release, and marks an
                  item recovered only after final owner confirmation.
                </p>
              </div>
              <div className="lg:col-span-5 rounded-2xl overflow-hidden border border-border shadow-card order-1 lg:order-2">
                <img
                  src={featureHubHandoverImg}
                  alt="Secure modern recovery locker bay and handover lounge"
                  referrerPolicy="no-referrer"
                  className="w-full h-72 object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Privacy & Security */}
        <section id="privacy-security" className="max-w-6xl mx-auto px-4 sm:px-8 py-16">
          <div className="bg-sidebar text-white rounded-2xl p-8 sm:p-12 space-y-8 shadow-card">
            <div className="max-w-2xl space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-teal">
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>Zero-Trust Privacy &amp; Human Accountability</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Engineered so AI assists — and never overrides — ownership
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm text-slate-200">
              <div className="space-y-2 border-t border-white/15 pt-4">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <ShieldCheck className="w-4 h-4 text-teal" aria-hidden="true" />
                  <span>Isolated Private Clues</span>
                </div>
                <p className="leading-relaxed text-slate-300">
                  Exact addresses and hidden details are stored in a protected subcollection locked
                  by Firestore Security Rules so unauthorized users can never read them.
                </p>
              </div>
              <div className="space-y-2 border-t border-white/15 pt-4">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <CheckCircle2 className="w-4 h-4 text-teal" aria-hidden="true" />
                  <span>Automated Leak-Check Guard</span>
                </div>
                <p className="leading-relaxed text-slate-300">
                  Verification questions are scanned server-side for secret tokens or leading yes/no
                  phrasing and regenerated automatically if any leak is detected.
                </p>
              </div>
              <div className="space-y-2 border-t border-white/15 pt-4">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <Lock className="w-4 h-4 text-teal" aria-hidden="true" />
                  <span>Prompt-Injection Defense</span>
                </div>
                <p className="leading-relaxed text-slate-300">
                  Claimant answers are treated strictly as untrusted data. Only the original
                  reporter can approve or reject ownership after manual inspection.
                </p>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-60 text-ink font-semibold text-sm transition-colors whitespace-nowrap"
              >
                <span>{signingIn ? 'Signing in...' : 'Start with Google Sign-In'}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface py-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-muted">
          <span className="font-semibold text-ink">FINDORA AI</span>
          <span>Google-verified authentication · Server-side Gemini analysis · Zero fake data</span>
        </div>
      </footer>
    </div>
  );
};
