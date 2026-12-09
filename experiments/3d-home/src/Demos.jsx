import gsap from 'gsap'
import { SplitText } from 'gsap/SplitText'

// Small animated product mock-ups. Each one loops a short "this is how you use it" story.
// Figures are sample data for the demo only.

const Check = () => (
  <svg viewBox="0 0 24 24" className="ico" aria-hidden="true"><path d="M5 12.5 10 17 19 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
)

export function SuperAgentDemo() {
  return (
    <div className="demo demo-sa" data-demo="sa" aria-hidden="true">
      <div className="demo-bar"><span className="dot" /><span className="dot" /><span className="dot" /><b>Super Agent · on your server</b></div>
      <div className="sa-net">
        <div className="sa-core"><span>Core</span></div>
        {['Inbox', 'Orders', 'Sales', 'Admin'].map((n, i) => (
          <div className={'sa-node n' + i} key={n}><i />{n}</div>
        ))}
        <svg className="sa-wires" viewBox="0 0 300 160" preserveAspectRatio="none">
          {[[150, 80, 40, 22], [150, 80, 260, 22], [150, 80, 40, 138], [150, 80, 260, 138]].map(([x1, y1, x2, y2], i) => (
            <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
          ))}
        </svg>
      </div>
      <ol className="sa-feed">
        <li><span className="tag">Inbox</span>New order from Harbour Café</li>
        <li><span className="tag">Orders</span>Checked stock: 40 lunch boxes available</li>
        <li><span className="tag">Sales</span>Quote drafted: $520 + GST</li>
        <li className="is-wait"><span className="tag">You</span>Waiting for your approval</li>
      </ol>
      <div className="demo-foot"><Check /> Data stays on-premises</div>
    </div>
  )
}

export function AgentRoomDemo() {
  const msgs = [
    ['C', 'Claude', 'Plan posted: three tasks, done-when attached.'],
    ['X', 'Codex', 'Claimed task 2. Migration ready for review.'],
    ['R', 'Robin', 'Approved. Ship after verification.'],
    ['G', 'Gemini', 'Verified against the evidence. Tests pass.'],
  ]
  return (
    <div className="demo demo-ar" data-demo="ar" aria-hidden="true">
      <div className="demo-bar"><span className="dot" /><span className="dot" /><span className="dot" /><b>room / release-2.4</b><span className="live">4 online</span></div>
      <ol className="ar-chat">
        {msgs.map(([a, n, t]) => (
          <li key={a} className={a === 'R' ? 'is-human' : ''}>
            <span className="av">{a}</span>
            <div><b>{n}</b><p>{t}</p></div>
          </li>
        ))}
      </ol>
      <div className="ar-task">
        <span>Task 2 · Migration</span>
        <span className="ar-status"><em className="s-review">In review</em><em className="s-ok"><Check /> Verified</em></span>
      </div>
    </div>
  )
}

export function MailCopilotDemo() {
  return (
    <div className="demo demo-mc" data-demo="mc" aria-hidden="true">
      <div className="mc-mail">
        <div className="mc-from"><span className="av">S</span><div><b>Sarah, Harbour Café</b><p>Quote for 40 lunch boxes, Friday?</p></div></div>
        <div className="mc-draft">
          <span className="mc-label">Draft reply · from your price list</span>
          <p className="mc-type">Hi Sarah, 40 lunch boxes for Friday come to $520 + GST, delivered by 11:30. Shall I confirm the order?</p>
        </div>
      </div>
      <div className="mc-wa">
        <span className="mc-wa-head">WhatsApp</span>
        <p>Reply to Sarah is ready. Send it?</p>
        <div className="mc-btns"><span className="b-edit">Edit</span><span className="b-ok">Approve & send</span></div>
        <span className="mc-sent"><Check /> Sent in your voice</span>
      </div>
    </div>
  )
}

export function TaxTidyDemo() {
  const rows = [['Total sales', 48260, '$'], ['Total purchases', 21940, '$'], ['Invoices matched', 137, ''], ['GST to pay', 3433, '$']]
  return (
    <div className="demo demo-tt" data-demo="tt" aria-hidden="true">
      <div className="demo-bar"><span className="dot" /><span className="dot" /><span className="dot" /><b>GST return · Sep – Oct</b></div>
      <div className="tt-scan">
        {['inv-0412.pdf', 'Bunnings receipt', 'Xero export', 'inv-0419.pdf', 'Fuel card'].map((f) => (
          <span key={f} className="tt-file">{f}<Check /></span>
        ))}
      </div>
      <dl className="tt-rows">
        {rows.map(([k, v, pre]) => (
          <div key={k} className={k === 'GST to pay' ? 'is-total' : ''}>
            <dt>{k}</dt>
            <dd data-to={v} data-pre={pre}>{pre}0</dd>
          </div>
        ))}
      </dl>
      <div className="tt-stamp"><Check /> Approved by you</div>
      <span className="demo-note">Sample figures</span>
    </div>
  )
}

const fmt = (n, pre) => pre + Math.round(n).toLocaleString('en-NZ')

// Build the looping timeline for one demo element.
export function buildDemo(el) {
  const type = el.dataset.demo
  const q = gsap.utils.selector(el)
  const tl = gsap.timeline({ paused: true, repeat: -1, repeatDelay: 2.2, defaults: { ease: 'power3.out' } })

  if (type === 'sa') {
    tl.set(q('.sa-feed li'), { autoAlpha: 0, x: -12 })
      .set(q('.sa-node'), { opacity: 0.35 })
      .set(q('.sa-wires line'), { strokeDashoffset: 200 })
      .from(q('.sa-core'), { scale: 0.6, autoAlpha: 0, duration: 0.6 })
    q('.sa-feed li').forEach((li, i) => {
      const node = q('.sa-node')[i]
      const wire = q('.sa-wires line')[i]
      tl.to(wire, { strokeDashoffset: 0, duration: 0.5, ease: 'power2.inOut' }, '+=0.25')
      if (node) tl.to(node, { opacity: 1, duration: 0.3 }, '<0.3').fromTo(node, { scale: 1 }, { scale: 1.08, duration: 0.18, yoyo: true, repeat: 1 }, '<')
      tl.to(li, { autoAlpha: 1, x: 0, duration: 0.5 }, '<')
    })
    tl.to(q('.is-wait'), { backgroundColor: 'rgba(214,181,116,.16)', duration: 0.4, yoyo: true, repeat: 3 }, '+=0.2')
  }

  if (type === 'ar') {
    tl.set(q('.ar-chat li'), { autoAlpha: 0, y: 14 })
      .set(q('.s-ok'), { autoAlpha: 0, yPercent: 100 })
      .set(q('.s-review'), { autoAlpha: 1, yPercent: 0 })
      .to(q('.ar-chat li'), { autoAlpha: 1, y: 0, duration: 0.55, stagger: 0.9 })
      .to(q('.s-review'), { autoAlpha: 0, yPercent: -100, duration: 0.4 }, '-=0.2')
      .to(q('.s-ok'), { autoAlpha: 1, yPercent: 0, duration: 0.4 }, '<')
      .fromTo(q('.ar-task'), { boxShadow: '0 0 0 0 rgba(214,181,116,0)' }, { boxShadow: '0 0 0 6px rgba(214,181,116,.18)', duration: 0.5, yoyo: true, repeat: 1 }, '<')
  }

  if (type === 'mc') {
    const split = SplitText.create(q('.mc-type'), { type: 'chars' })
    tl.set(q('.mc-from'), { autoAlpha: 0, y: 12 })
      .set(q('.mc-draft'), { autoAlpha: 0 })
      .set(split.chars, { opacity: 0 })
      .set(q('.mc-wa'), { autoAlpha: 0, y: 24 })
      .set(q('.mc-sent'), { autoAlpha: 0 })
      .set(q('.mc-btns'), { autoAlpha: 1 })
      .set(q('.b-ok'), { scale: 1 })
      .to(q('.mc-from'), { autoAlpha: 1, y: 0, duration: 0.5 })
      .to(q('.mc-draft'), { autoAlpha: 1, duration: 0.3 }, '+=0.4')
      .to(split.chars, { opacity: 1, duration: 0.01, stagger: 0.022, ease: 'none' })
      .to(q('.mc-wa'), { autoAlpha: 1, y: 0, duration: 0.6 }, '+=0.3')
      .to(q('.b-ok'), { scale: 0.92, duration: 0.12, yoyo: true, repeat: 1 }, '+=0.7')
      .to(q('.mc-btns'), { autoAlpha: 0, duration: 0.2 })
      .to(q('.mc-sent'), { autoAlpha: 1, duration: 0.3 })
  }

  if (type === 'tt') {
    const dds = q('.tt-rows dd')
    tl.set(q('.tt-file'), { autoAlpha: 0, scale: 0.9 })
      .set(q('.tt-file .ico'), { autoAlpha: 0 })
      .set(q('.tt-stamp'), { autoAlpha: 0, scale: 1.4, rotate: -8 })
      .add(() => dds.forEach((d) => { d.textContent = fmt(0, d.dataset.pre) }))
      .to(q('.tt-file'), { autoAlpha: 1, scale: 1, duration: 0.35, stagger: 0.15 })
      .to(q('.tt-file .ico'), { autoAlpha: 1, duration: 0.2, stagger: 0.15 }, '-=0.3')
    dds.forEach((d, i) => {
      const o = { v: 0 }
      tl.to(o, { v: +d.dataset.to, duration: 1.1, ease: 'power2.out', onUpdate: () => { d.textContent = fmt(o.v, d.dataset.pre) } }, i === 0 ? '+=0.1' : '<0.2')
    })
    tl.to(q('.tt-stamp'), { autoAlpha: 1, scale: 1, rotate: -4, duration: 0.45, ease: 'back.out(2.5)' }, '+=0.3')
  }

  return tl
}
