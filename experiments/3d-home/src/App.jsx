import { useRef, Suspense, lazy } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import { useGSAP } from '@gsap/react'
import Lenis from 'lenis'
import { sceneState, reducedMotion } from './state'
import { SuperAgentDemo, AgentRoomDemo, MailCopilotDemo, TaxTidyDemo, buildDemo } from './Demos.jsx'

const Scene = lazy(() => import('./Scene.jsx'))

gsap.registerPlugin(ScrollTrigger, SplitText, useGSAP)

const MARQUEE = ['inbox', 'quotes', 'orders', 'GST returns', 'workflows', 'agents', 'approvals']

const PRODUCTS = [
  {
    n: '01', name: 'Super Agent', line: 'A digital team that runs on your own servers.',
    pts: ['A local model on hardware we install, so your data stays in your network', 'Works from your price lists, procedures and past emails', 'Sales, inbox, orders and admin agents, coordinated by one core'],
    url: 'https://superagent4u.com', host: 'superagent4u.com', Demo: SuperAgentDemo,
  },
  {
    n: '02', name: 'Agent Room', line: 'One room where AI agents and people work as a team.',
    pts: ['Claude Code, Codex, Cursor and Gemini join the same room over MCP', 'A task board where work is done only when an independent verifier signs off', 'Decisions and project memory kept as a shared record'],
    url: 'https://agent-room.com', host: 'agent-room.com', Demo: AgentRoomDemo,
  },
  {
    n: '03', name: 'Mail Copilot', line: 'Your inbox, answered in your voice.',
    pts: ['Drafts replies from your prices, contracts and past emails', 'Nothing is sent until you approve, on WhatsApp or the web', 'Works with Gmail, Outlook and any IMAP mailbox'],
    url: 'https://mail-copilot.com', host: 'mail-copilot.com', Demo: MailCopilotDemo,
  },
  {
    n: '04', name: 'TaxTidy', line: 'NZ tax records, tidied by agents. Signed off by you.',
    pts: ['Agents collect invoices from Gmail or Outlook and sort transactions', 'GST checked line by line; you approve the exact return figures', 'Works with any MCP-capable agent, across several entities'],
    url: 'https://taxtidy.club', host: 'taxtidy.club', Demo: TaxTidyDemo,
  },
]

const LOOP = [
  ['AI', 'Reads', 'The email, invoice or order as it arrives'],
  ['AI', 'Drafts', 'The reply, quote, order or return'],
  ['AI', 'Checks', 'Against your prices, stock and rules'],
  ['You', 'Decide', 'Approve, edit or reject. Nothing goes out without you.'],
]

const SERVICES = [
  ['Revenue Growth', 'Connect inquiry, quoting and follow-up so every opportunity has a next step.'],
  ['Cost Reduction', 'Find the repeat data entry and disconnected tools worth simplifying.'],
  ['Workflow Optimisation', 'Make rules, handoffs and exceptions visible, then shape a flow people follow.'],
  ['AI Automation', 'AI for interpretation, exact rules for calculations, people for exceptions.'],
  ['Solutions & Integration', 'Portals, workspaces and integrations around the systems you already run.'],
  ['Digital Strategy', 'Turn a priority into a scoped plan, success measures and a staged route.'],
]

const STEPS = [
  ['Discover', 'We map the workflow, its data and the outcome you want to improve.', 'A workflow map'],
  ['Design', 'Rules and edge cases made explicit; scope and acceptance agreed.', 'Scope and test examples'],
  ['Build', 'Products configured, software and integrations built, with review built in.', 'A tested, working system'],
  ['Embed', 'Rollout with your team, handover, and measured improvement.', 'Results you can measure'],
]

function Mark({ className }) {
  return (
    <svg className={className} viewBox="-240 -275 480 550" aria-hidden="true">
      <defs>
        <linearGradient id="ig" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a7813d" /><stop offset=".45" stopColor="#d6b574" />
          <stop offset=".6" stopColor="#e9d3a0" /><stop offset="1" stopColor="#b8914a" />
        </linearGradient>
      </defs>
      <g fill="url(#ig)">
        <polygon points="8,-265 226,-140 226,-10 8,-135" />
        <polygon points="-228,-125 -112,-192 -112,48 -228,-19" />
        <polygon points="-92,-115.6 92,-9.4 92,115.6 -92,9.4" />
        <polygon points="228,125 112,192 112,-48 228,19" />
        <polygon points="-8,265 -226,140 -226,10 -8,135" />
      </g>
    </svg>
  )
}

const Arrow = () => (
  <svg className="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M8 5h11v11" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
)

export default function App() {
  const root = useRef()

  useGSAP(
    () => {
      // ---------- smooth scroll ----------
      const lenis = new Lenis({ lerp: reducedMotion ? 1 : 0.09, smoothWheel: !reducedMotion })
      lenis.on('scroll', ScrollTrigger.update)
      const raf = (t) => lenis.raf(t * 1000)
      gsap.ticker.add(raf)
      gsap.ticker.lagSmoothing(0)
      lenis.stop()

      // ---------- marquee that speeds up with scroll velocity ----------
      const marquee = gsap.to('.marquee-inner', { xPercent: -50, duration: 30, ease: 'none', repeat: -1 })
      let boost = 0
      lenis.on('scroll', (e) => {
        sceneState.velocity = e.velocity
        boost = Math.min(Math.abs(e.velocity) * 0.25, 6)
      })
      const decay = () => {
        boost *= 0.92
        marquee.timeScale(1 + boost)
        sceneState.velocity *= 0.9
      }
      gsap.ticker.add(decay)

      // ---------- loader → hero intro ----------
      const counter = { v: 0 }
      const heroLines = SplitText.create('.hero .reveal', { type: 'lines', mask: 'lines', linesClass: 'ln' })
      gsap.set(heroLines.lines, { yPercent: 110 })
      gsap.set('.hero .fade', { autoAlpha: 0, y: 16 })

      const intro = gsap.timeline()
      intro
        .to(counter, {
          v: 100, duration: reducedMotion ? 0.2 : 1.8, ease: 'power2.inOut',
          onUpdate: () => { const el = document.querySelector('.loader-count'); if (el) el.textContent = String(Math.round(counter.v)).padStart(3, '0') },
        })
        .to('.loader-bar i', { scaleX: 1, duration: reducedMotion ? 0.2 : 1.8, ease: 'power2.inOut' }, 0)
        .add(() => { sceneState.ready = true })
        .to('.loader', { yPercent: -100, duration: 1.1, ease: 'expo.inOut' })
        .to(heroLines.lines, { yPercent: 0, duration: 1.2, ease: 'expo.out', stagger: 0.09 }, '-=0.45')
        .to('.marquee', { autoAlpha: 1, duration: 1 }, '<0.2')
        .to('.hero .fade', { autoAlpha: 1, y: 0, duration: 0.9, ease: 'power3.out', stagger: 0.06 }, '<0.1')
        .add(() => lenis.start())

      // ---------- 3D choreography, driven by scroll ----------
      const mm = gsap.matchMedia()
      // hero: logo sits to the right of the text on desktop, above it on mobile
      const wide = window.matchMedia('(min-width: 900px)').matches
      Object.assign(sceneState, wide ? { x: 1.55, y: -0.05, scale: 1 } : { x: 0, y: 1.45, scale: 0.95 })

      const toScene = (trigger, vars, start = 'top bottom', end = 'top top') =>
        gsap.to(sceneState, { ...vars, ease: 'none', scrollTrigger: { trigger, start, end, scrub: true } })

      toScene('.statement', { x: 2.3, y: 0.1, rotY: Math.PI * 0.6, scale: 0.85 })
      toScene('.products', { x: 2.8, y: 0.9, z: -1.2, rotY: Math.PI * 1.1, scale: 0.55 })
      toScene('.loop', { x: -2.6, y: 0, z: 0, rotX: 0.4, rotY: Math.PI * 1.6, scale: 0.8 })
      toScene('.services', { x: 3.3, y: -0.4, rotX: -0.2, rotY: Math.PI * 2.2, scale: 0.6 })
      toScene('.cta', { x: 0, y: 0.15, z: 0, rotX: 0, rotY: Math.PI * 3, scale: 1.25 }, 'top bottom', 'center center')

      // hero text drifts up and fades as you leave
      gsap.to('.hero-inner', {
        yPercent: -25, autoAlpha: 0, ease: 'none',
        scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true },
      })

      // ---------- statement: words light up as you scroll ----------
      const st = SplitText.create('.statement p', { type: 'words', wordsClass: 'w' })
      gsap.fromTo(st.words, { opacity: 0.12 }, {
        opacity: 1, stagger: 0.08, ease: 'none',
        scrollTrigger: { trigger: '.statement', start: 'top 70%', end: 'bottom 60%', scrub: true },
      })

      // ---------- headings: masked line reveals ----------
      gsap.utils.toArray('.h-reveal').forEach((el) => {
        const s = SplitText.create(el, { type: 'lines', mask: 'lines', linesClass: 'ln' })
        gsap.from(s.lines, {
          yPercent: 110, duration: 1.1, ease: 'expo.out', stagger: 0.08,
          scrollTrigger: { trigger: el, start: 'top 85%' },
        })
      })

      // ---------- products: pinned horizontal scroll on desktop ----------
      mm.add('(min-width: 900px) and (prefers-reduced-motion: no-preference)', () => {
        const track = document.querySelector('.products-track')
        const dist = () => track.scrollWidth - window.innerWidth + 80
        const hTween = gsap.to(track, {
          x: () => -dist(), ease: 'none',
          scrollTrigger: {
            id: 'products-h',
            trigger: '.products', start: 'top top', end: () => '+=' + dist(),
            pin: true, scrub: 1, invalidateOnRefresh: true, anticipatePin: 1,
            onUpdate: (self) => {
              const i = Math.min(3, Math.floor(self.progress * 4))
              const el = document.querySelector('.products-count b')
              if (el) el.textContent = String(i + 1).padStart(2, '0')
              gsap.set('.products-progress i', { scaleX: self.progress })
            },
          },
        })
      })

      // ---------- product demos: play while their card is on screen ----------
      const demoCards = gsap.utils.toArray('.p-card')
      const demoTls = demoCards.map((c) => buildDemo(c.querySelector('[data-demo]')))
      if (reducedMotion) demoTls.forEach((tl) => tl.seek(tl.duration() - 0.01).pause())
      else {
        // IntersectionObserver sees transformed (horizontally scrolled) cards too.
        const io = new IntersectionObserver(
          (entries) => entries.forEach((e) => {
            const tl = demoTls[demoCards.indexOf(e.target)]
            e.isIntersecting ? tl.play() : tl.pause()
          }),
          { threshold: 0.3 }
        )
        demoCards.forEach((c) => io.observe(c))
      }

      // ---------- generic fade-ups ----------
      gsap.utils.toArray('.up').forEach((el) => {
        gsap.from(el, { y: 40, autoAlpha: 0, duration: 1, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%' } })
      })
      gsap.from('.svc-row', {
        y: 30, autoAlpha: 0, duration: 0.9, ease: 'power3.out', stagger: 0.07,
        scrollTrigger: { trigger: '.svc-list', start: 'top 80%' },
      })
      gsap.from('.step', {
        y: 50, autoAlpha: 0, duration: 1, ease: 'power3.out', stagger: 0.12,
        scrollTrigger: { trigger: '.steps', start: 'top 80%' },
      })
      gsap.from('.loop-row', {
        x: -40, autoAlpha: 0, duration: 1, ease: 'power3.out', stagger: 0.12,
        scrollTrigger: { trigger: '.loop-list', start: 'top 80%' },
      })

      // ---------- header hides on scroll down ----------
      ScrollTrigger.create({
        start: 120, end: 'max',
        onUpdate: (self) => document.documentElement.classList.toggle('hdr-hidden', self.direction === 1),
      })

      // ---------- magnetic buttons + cursor (pointer devices only) ----------
      mm.add('(hover: hover) and (pointer: fine)', () => {
        const dot = document.querySelector('.cursor')
        const xTo = gsap.quickTo(dot, 'x', { duration: 0.35, ease: 'power3' })
        const yTo = gsap.quickTo(dot, 'y', { duration: 0.35, ease: 'power3' })
        const move = (e) => { xTo(e.clientX); yTo(e.clientY) }
        const over = (e) => dot.classList.toggle('is-link', !!e.target.closest('a, button'))
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerover', over)

        const mags = gsap.utils.toArray('.magnetic')
        const handlers = mags.map((el) => {
          const mx = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'elastic.out(1,0.4)' })
          const my = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'elastic.out(1,0.4)' })
          const m = (e) => { const r = el.getBoundingClientRect(); mx((e.clientX - r.left - r.width / 2) * 0.35); my((e.clientY - r.top - r.height / 2) * 0.35) }
          const l = () => { mx(0); my(0) }
          el.addEventListener('pointermove', m); el.addEventListener('pointerleave', l)
          return () => { el.removeEventListener('pointermove', m); el.removeEventListener('pointerleave', l) }
        })
        return () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerover', over)
          handlers.forEach((h) => h())
        }
      })

      // anchor links go through Lenis
      gsap.utils.toArray('a[href^="#"]').forEach((a) =>
        a.addEventListener('click', (e) => { e.preventDefault(); lenis.scrollTo(a.getAttribute('href'), { duration: 1.6 }) })
      )

      document.fonts?.ready.then(() => ScrollTrigger.refresh())

      return () => {
        gsap.ticker.remove(raf)
        gsap.ticker.remove(decay)
        lenis.destroy()
      }
    },
    { scope: root }
  )

  return (
    <div ref={root}>
      <div className="loader" aria-hidden="true">
        <Mark className="loader-mark" />
        <div className="loader-bar"><i /></div>
        <span className="loader-count">000</span>
      </div>

      <Suspense fallback={null}>
        <Scene />
      </Suspense>
      <div className="cursor" aria-hidden="true" />

      <header className="hdr">
        <a href="#top" className="brand magnetic" aria-label="INNOPRO, back to top">
          <Mark className="brand-mark" /><span>INNOPRO</span>
        </a>
        <nav className="nav" aria-label="Main">
          <a href="#products">Products</a>
          <a href="#services">Services</a>
          <a href="#process">Process</a>
          <a href="#contact" className="nav-cta magnetic">Book a discovery call</a>
        </nav>
      </header>

      <main id="top">
        {/* HERO */}
        <section className="hero">
          <div className="hero-inner">
            <p className="eyebrow fade">Scroll to explore</p>
            <h1 className="hero-title">
              <span className="reveal">AI that works</span>
              <span className="marquee" aria-hidden="true">
                <span className="marquee-inner">
                  {[...MARQUEE, ...MARQUEE].map((w, i) => (
                    <span key={i} className="mq-item">{w}<span className="mq-dash">–</span></span>
                  ))}
                </span>
              </span>
              <span className="sr-only">for your inbox, quotes, orders and GST returns,</span>
              <span className="reveal">inside your <em>business.</em></span>
            </h1>
            <p className="hero-sub fade">AI drafts, checks and prepares. Your people decide.</p>
          </div>
          <div className="hero-foot">
            <a href="#contact" className="hero-link fade magnetic"><i />Get in touch</a>
            <p className="fade">AI products & technology consulting<br />Made in New Zealand</p>
          </div>
        </section>

        {/* STATEMENT */}
        <section className="statement">
          <span className="kicker up">( What we do )</span>
          <p>
            We build AI that takes on the routine work of a small business, from the inbox to the tax return,
            and leaves every decision that matters with your people.
          </p>
        </section>

        {/* PRODUCTS */}
        <section className="products" id="products">
          <div className="products-head">
            <span className="kicker">( The product family )</span>
            <h2 className="h-reveal">Four products.<br /><em>One way of working.</em></h2>
            <div className="products-meta">
              <span className="products-count"><b>01</b> / 04</span>
              <span className="products-progress"><i /></span>
            </div>
          </div>
          <div className="products-track">
            {PRODUCTS.map((p) => (
              <article className="p-card" key={p.n}>
                <div className="p-body">
                  <span className="p-num" aria-hidden="true">{p.n}</span>
                  <h3>{p.name}</h3>
                  <p className="p-line">{p.line}</p>
                  <ul>{p.pts.map((t) => <li key={t}>{t}</li>)}</ul>
                  <a className="p-link" href={p.url} target="_blank" rel="noreferrer">
                    {p.host} <Arrow /><span className="sr-only">(opens in a new tab)</span>
                  </a>
                </div>
                <div className="p-demo">
                  <span className="p-demo-label">See how it works</span>
                  <p.Demo />
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* LOOP */}
        <section className="loop">
          <div className="loop-grid">
            <div />
            <div>
              <span className="kicker up">( How every product works )</span>
              <ol className="loop-list">
                {LOOP.map(([who, verb, txt], i) => (
                  <li className={'loop-row' + (who === 'You' ? ' is-you' : '')} key={verb}>
                    <span className="loop-i">0{i + 1}</span>
                    <span className="loop-who">{who}</span>
                    <span className="loop-verb">{verb}</span>
                    <span className="loop-txt">{txt}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* SERVICES */}
        <section className="services" id="services">
          <span className="kicker up">( Business & technology consulting )</span>
          <h2 className="h-reveal">From business problem<br />to <em>working system.</em></h2>
          <ul className="svc-list">
            {SERVICES.map(([t, d], i) => (
              <li className="svc-row" key={t}>
                <span className="svc-i">0{i + 1}</span>
                <span className="svc-t">{t}</span>
                <span className="svc-d">{d}</span>
                <Arrow />
              </li>
            ))}
          </ul>
        </section>

        {/* PROCESS */}
        <section className="process" id="process">
          <span className="kicker up">( How we work )</span>
          <h2 className="h-reveal">Start small.<br /><em>Scale what works.</em></h2>
          <ol className="steps">
            {STEPS.map(([t, d, g], i) => (
              <li className="step" key={t}>
                <span className="step-i">0{i + 1}</span>
                <h3>{t}</h3>
                <p>{d}</p>
                <p className="step-get">You get · {g}</p>
              </li>
            ))}
          </ol>
          <p className="process-note up">Your team reviews each stage before the next one starts.</p>
        </section>

        {/* CTA */}
        <section className="cta" id="contact">
          <h2 className="h-reveal">Let’s find the work<br />AI should do <em>for you.</em></h2>
          <div className="cta-row up">
            <a className="btn-gold magnetic" href="mailto:hello@innopro.co.nz?subject=Discovery%20call">Book a discovery call</a>
            <a className="cta-mail" href="mailto:hello@innopro.co.nz">hello@innopro.co.nz</a>
          </div>
        </section>
      </main>

      <footer className="ftr">
        <div className="ftr-brand"><Mark className="brand-mark" /><span>INNOPRO</span></div>
        <p>Business & Technology Consulting. Turning ideas into business value.</p>
        <p className="ftr-small">© 2026 INNOPRO · New Zealand · Products by Kiwi Knowledge</p>
      </footer>
    </div>
  )
}
