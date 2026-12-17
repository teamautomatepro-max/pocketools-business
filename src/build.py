#!/usr/bin/env python3
"""Builds the static pages of business.getpocketools.com into site/.

Plain Python, no dependencies. Run:  python3 src/build.py
Every page shares one header, footer and stylesheet. Tool data lives in TOOLS below.
"""
import html
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / 'site'
DOMAIN = 'https://business.getpocketools.com'

# Launch rule (Fahim, Dec 17): a tool only goes live on the site once its Gumroad listing is ready.
# status: 'soon' = card only, 'preview' = page built but not launched, 'live' = launched.
# 'live' needs the published Gumroad link in 'gumroad', or the build stops.
# The same link goes in the Business Leads sheet, Tools tab, paymentLink column: the buy form emails it.

TOOLS = [
    {'slug': 'owner-tenant-portal', 'drop': '01', 'date': 'Mon, Dec 21', 'trade': 'Property managers',
     'name': 'Owner &amp; Tenant Portal', 'status': 'preview', 'gumroad': 'https://pocketools.gumroad.com/l/owner-tenant-portal',
     'blurb': 'One private link per owner: repair progress, quotes to sign, invoices, documents and messages.'},
    {'slug': 'job-portal', 'drop': '02', 'date': 'Mon, Dec 28', 'trade': 'Remodelers and contractors',
     'name': 'Job Portal', 'status': 'soon',
     'blurb': 'Progress, site photos, signed quotes and invoices in one link per homeowner.'},
    {'slug': 'document-collector', 'drop': '03', 'date': 'Mon, Jan 4', 'trade': 'Accounting and bookkeeping firms',
     'name': 'Tax-season Document Collector', 'status': 'soon',
     'blurb': 'Each client gets a checklist link to upload their documents. You see who is missing what.'},
    {'slug': 'clinic-intake', 'drop': '04', 'date': 'Mon, Jan 11', 'trade': 'Clinics',
     'name': 'Clinic Intake &amp; Reminders', 'status': 'soon',
     'blurb': 'Online intake forms, appointment reminders and follow-ups for small practices.'},
]

FONTS = ('<link rel="preconnect" href="https://fonts.googleapis.com">'
         '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
         '<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800'
         '&amp;family=Inter:wght@400;500;600&amp;display=swap" rel="stylesheet">')

NAV = [('/tools/', 'Tools'), ('/pricing', 'Pricing'), ('/about', 'About')]


def header(dark=True):
    links = ''.join(f'<a href="{h}">{t}</a>' for h, t in NAV)
    cls = 'top' if dark else 'top light'
    return (f'<header class="wrap {cls}"><a class="brand" href="/"><span class="mark" aria-hidden="true">P</span>'
            f'Pocketools Business</a><nav class="nav" aria-label="Main">{links}'
            f'<a class="btn-sm" href="/book">Book a call</a></nav></header>')


FOOTER = ('<footer><div class="wrap row"><div>Fahim Feroz Ali with Pocketools. Tools that run on your own Google account.</div>'
          '<nav aria-label="Footer"><a href="/tools/">Tools</a><a href="/pricing">Pricing</a><a href="/about">About</a>'
          '<a href="/book">Contact</a><a href="https://www.linkedin.com/in/fahimferozali" rel="noopener">LinkedIn</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></div></footer>')


def page(path, title, desc, body, og='/img/otp-og.jpg', dark_header=True, noindex=False):
    canon = DOMAIN + (path if path != '/index' else '/')
    top = f'<div class="dark">{header()}' if dark_header else f'{header(False)}'
    robots = '<meta name="robots" content="noindex">' if noindex else ''
    doc = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
{robots}<link rel="canonical" href="{canon}">
<meta property="og:type" content="website">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{canon}">
<meta property="og:image" content="{DOMAIN}{og}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
{FONTS}
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
{top}
{body}
{FOOTER}
<script src="/assets/site.js" defer></script>
</body>
</html>
'''
    return doc


def lead_form(tool='', niche='', button='Notify me', ok='Thanks! You\'re on the list.', reveal='', placeholder='you@business.com', cls=''):
    rev = f' data-reveal="{reveal}"' if reveal else ''
    return (f'<form class="lead {cls}" data-ok="{html.escape(ok)}"{rev}>'
            f'<label class="sr" for="em-{tool or "x"}-{button[:4]}">Email</label>'
            f'<input id="em-{tool or "x"}-{button[:4]}" type="email" name="email" required autocomplete="email" placeholder="{placeholder}">'
            f'<input type="hidden" name="tool" value="{tool}"><input type="hidden" name="niche" value="{niche}"><input type="hidden" name="consent" value="yes">'
            f'<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">'
            f'<button class="btn btn-red" type="submit">{button}</button>'
            f'<div class="form-msg" role="status" aria-live="polite"></div></form>')


def tool_cards(current='owner-tenant-portal'):
    out = []
    for t in TOOLS:
        now = ' now' if t['slug'] == current else ''
        state = {'live': 'Live', 'preview': 'Launching'}.get(t['status'], 'Coming soon')
        link = (f'<a class="card-link" href="/tools/{t["slug"]}/">See the tool</a>' if t['status'] in ('live', 'preview')
                else f'<a class="card-link" href="/tools/#notify">Get notified</a>')
        out.append(f'<div class="card{now}"><div class="num">{t["drop"]}</div><div class="meta">{t["date"]} &middot; {state}</div>'
                   f'<h3 style="margin-top:6px">{t["trade"]}</h3><p>{t["name"]}</p>{link}</div>')
    return ''.join(out)


PRICES = '''<div class="prices">
<div class="price"><div class="eyebrow" style="color:var(--muted)">Do it yourself</div><h3 style="margin-top:8px">Template</h3><div class="amt">$100</div>
<ul><li>Your own copy of the tool</li><li>Step-by-step setup guide</li><li>Sample data to try it first</li><li>Instant delivery by email</li></ul>
<a class="btn btn-ink" href="/tools/">Choose a tool</a></div>
<div class="price pop"><div class="eyebrow">Most popular</div><h3 style="margin-top:8px">Setup and customization</h3><div class="amt">$300 to $1,000</div>
<ul><li>Set up on your Google account</li><li>Your logo, colors and wording</li><li>Your clients or properties imported</li><li>A walkthrough call so your team can run it</li></ul>
<a class="btn btn-red" href="/book?plan=setup">Book a 15-minute call</a></div>
<div class="price"><div class="eyebrow" style="color:var(--muted)">When you grow</div><h3 style="margin-top:8px">Full-stack upgrade</h3><div class="amt">From $2k</div>
<ul><li>A custom web app on your own domain</li><li>Logins and roles for staff and clients</li><li>Online payments and integrations</li><li>Built from the tool you already use</li></ul>
<a class="btn btn-line" href="/book?plan=fullstack">Talk to us</a></div>
</div>'''


def home():
    t = TOOLS[0]
    body = f'''<main id="main">
<div class="wrap hero">
<div class="hero-text">
<div class="dropno"><b>{t["drop"]}</b><span>Drop {t["drop"]} &middot; {t["date"]}<br>For property managers</span></div>
<h1>A ready-made tool for a different trade, every Monday.</h1>
<p class="lede">Small business tools that run on your own Google account, with no monthly software fees. This week: the Owner &amp; Tenant Portal for property managers.</p>
<div class="row" style="margin-top:28px"><a class="btn btn-red" href="/tools/{t["slug"]}/">See this week&rsquo;s tool</a><a class="btn btn-line" href="#drops">All drops</a></div>
</div>
<div class="hero-art" aria-hidden="true">
<div class="shot-desk"><img src="/img/otp-dashboard.jpg" alt="" width="1330" height="588"></div>
<div class="shot-phone"><img src="/img/otp-phone.jpg" alt="" width="430" height="930"></div>
</div>
</div>
</div>
<section id="drops"><div class="wrap">
<div class="sec-head"><h2>A new trade every Monday</h2><p>Each drop is a complete tool with a walkthrough video and real setup steps. Built on Google Sheets, Drive and Gmail.</p></div>
<div class="grid g4">{tool_cards()}</div>
</div></section>
<section style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>How it works</h2></div>
<div class="grid g3 steps">
<div class="step"><h3>Pick your tool</h3><p class="note">Watch the walkthrough and check it fits how you work.</p></div>
<div class="step"><h3>Get your copy</h3><p class="note">Enter your email, pay $100 through Gumroad, and your copy link arrives by email.</p></div>
<div class="step"><h3>Go live, or let us do it</h3><p class="note">Follow the guide, or have it set up with your branding and data.</p></div>
</div></div></section>
<section style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>Pick how much help you want</h2><p>One-time prices in USD. No subscriptions.</p></div>
{PRICES}
</div></section>
<section style="padding-top:0"><div class="wrap">
<div class="cta"><div><h2 style="font-size:32px">Get next Monday&rsquo;s drop by email</h2><p>One email a week: the new tool, its walkthrough and the launch price.</p></div>
{lead_form(niche="newsletter", button="Subscribe", ok="You're subscribed. See you Monday.")}</div>
</div></section>
</main>'''
    return page('/index', 'Pocketools Business: a ready-made tool for your trade, every Monday',
                'Small business tools that run on your own Google account. A new tool for a different trade every Monday. Templates from $100.', body)


def portal():
    t = TOOLS[0]
    body = f'''<main id="main">
<div class="wrap hero">
<div class="hero-text">
<div class="dropno"><b>01</b><span>Drop 01 &middot; {t["date"]}<br>For property managers</span></div>
<h1>&ldquo;Any update on the repair?&rdquo; Answered before they ask.</h1>
<p class="lede">The Owner &amp; Tenant Portal gives each owner one private link with repair progress, quotes to sign, invoices, documents and messages. You run it all from your own Google account.</p>
<div class="row" style="margin-top:28px"><a class="btn btn-red" href="/tools/owner-tenant-portal/buy">Get the template for $100</a><a class="btn btn-line" href="#demo">Watch the walkthrough</a></div>
</div>
<div class="hero-art"><div class="shot-desk crop"><img src="/img/otp-portal-desk.jpg" alt="The owner's portal: job progress, timeline and messages" width="860" height="883"></div>
<div class="shot-phone"><img src="/img/otp-phone.jpg" alt="The same portal on a phone" width="430" height="930"></div></div>
</div>
</div>
<nav class="jump" aria-label="On this page"><div class="wrap"><a href="#problem">The problem</a><a href="#demo">Walkthrough</a><a href="#how">How it works</a><a href="#features">Features</a><a href="#scenarios">Examples</a><a href="#limits">Limits</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a></div></nav>

<section id="problem"><div class="wrap">
<div class="sec-head"><h2>Your phone shouldn&rsquo;t be the status page</h2><p>Owners want to know what&rsquo;s happening with their property. Right now the answers live in your texts, your inbox and your head.</p></div>
<div class="grid g3">
<div class="card"><h3>&ldquo;Is the plumber booked yet?&rdquo;</h3><p>The same status questions arrive by text, email and phone, and each one pulls you off real work.</p></div>
<div class="card"><h3>&ldquo;Can you resend that invoice?&rdquo;</h3><p>Invoices, quotes and photos are spread across email threads that owners can&rsquo;t find later.</p></div>
<div class="card"><h3>&ldquo;Did I approve that quote?&rdquo;</h3><p>Approvals happen in replies and phone calls, so there&rsquo;s no signed record when questions come up.</p></div>
</div></div></section>

<section id="demo" style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>See it in 60 seconds</h2></div>
<div class="video"><video controls preload="none" playsinline poster="/img/otp-video-poster.jpg" width="1920" height="1080"><source src="/video/owner-tenant-portal-demo.mp4" type="video/mp4">Your browser can&rsquo;t play this video.</video></div>
<p class="note" style="margin-top:12px">Walkthrough with sample data from a fictional company. The property management version is added to this page during launch week.</p>
</div></section>

<section id="how" style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>How it works</h2></div>
<div class="grid g3 steps">
<div class="step"><h3>You get your copy</h3><p class="note">Buy the template and copy it to your Google account. Or send us your logo and details and we set it up for you.</p></div>
<div class="step"><h3>Add your owners and jobs</h3><p class="note">Add each owner, property and repair in a simple dashboard. Upload photos and documents from your phone.</p></div>
<div class="step"><h3>Send one link</h3><p class="note">Each owner gets a private link. No app and no password. They check it whenever they like.</p></div>
</div></div></section>

<section id="features" style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>What&rsquo;s inside</h2></div>
<div class="feature"><div class="ft"><h3>One private link per owner</h3><p>Owners see progress on every job, the next step, photos and documents. Nothing to install and nothing to log in to. You can replace a link at any time.</p><ul class="ticks"><li>Progress bar and milestones</li><li>Photos and documents in one place</li><li>Works on any phone</li></ul></div><div class="fi"><img src="/img/otp-portal.jpg" alt="Owner portal with progress and timeline" loading="lazy" width="1320" height="883"></div></div>
<div class="feature"><div class="ft"><h3>Quotes signed online</h3><p>Send a quote with every line item. The owner types their name, signs with a finger and approves. A signed PDF is saved to your Google Drive automatically.</p><ul class="ticks"><li>Typed name and drawn signature</li><li>Signed PDF with date and time</li><li>Change requests in one tap</li></ul></div><div class="fi"><img src="/img/otp-sign.jpg" alt="Quote approval with a drawn signature next to the signed PDF" loading="lazy" width="1100" height="921"></div></div>
<div class="feature"><div class="ft"><h3>Your dashboard for every job</h3><p>See active jobs, quotes waiting for approval and unpaid invoices at a glance. Filter by status, add milestones and mark invoices paid.</p><ul class="ticks"><li>Invoices marked paid, due or overdue</li><li>Quotes from your own price list</li><li>Protected with your admin PIN</li></ul></div><div class="fi"><img src="/img/otp-dashboard.jpg" alt="Admin dashboard with stat cards and job cards" loading="lazy" width="1330" height="588"></div></div>
<div class="feature"><div class="ft"><h3>Updates go out for you</h3><p>Owners get an email when a milestone is done, a file is shared or a quote is ready. Every Monday they get a short summary without you writing a word.</p><ul class="ticks"><li>Milestone, file, quote and invoice emails</li><li>Weekly summary every Monday</li><li>You hear when they approve or reply</li></ul></div><div class="fi"><img src="/img/otp-emails.jpg" alt="Milestone email and weekly summary email on phones" loading="lazy" width="1000" height="1053"></div></div>
</div></section>

<section id="scenarios" style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>How it runs in a real week</h2><p>Illustrative examples: fictional businesses, realistic numbers. Not client results. More examples are added during launch week.</p></div>
<div class="grid g2">
<article class="scenario" id="scenario-harbor"><span class="pill grey">Fictional example</span><h3 style="margin-top:12px">A 40-unit residential manager</h3>
<dl><dt>Before</dt><dd>Owners text and email for updates on repairs. Each reply means finding the photos, the quote and the invoice.</dd>
<dt>With the portal</dt><dd>Each owner has one link. The manager ticks a milestone from their phone, and the owner gets an email.</dd>
<dt>The math</dt><dd>If 20 owners ask once a week and each answer takes 6 minutes, that&rsquo;s 2 hours a week of status messages.</dd></dl></article>
<article class="scenario" id="scenario-quote"><span class="pill grey">Fictional example</span><h3 style="margin-top:12px">A water heater replacement</h3>
<dl><dt>Before</dt><dd>The quote goes out by email, the owner replies &ldquo;ok&rdquo; a day later, and nobody can find it next month.</dd>
<dt>With the portal</dt><dd>The owner opens the quote, signs on their phone and approves. The signed PDF lands in the property&rsquo;s Drive folder.</dd>
<dt>The result</dt><dd>One signed record per approval, found in seconds when the invoice goes out.</dd></dl></article>
</div></div></section>

<section style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>Who it&rsquo;s for</h2></div>
<div class="grid g3">
<div class="card"><h3>Residential property managers</h3><p>Repairs, turnovers and owner approvals across a portfolio of rentals.</p></div>
<div class="card"><h3>Condo and HOA managers</h3><p>Board updates on projects, quotes for approval and shared documents.</p></div>
<div class="card"><h3>Small landlords with a crew</h3><p>Keep every owner or tenant informed while your handyman does the work.</p></div>
</div></div></section>

<section id="limits" style="padding-top:0"><div class="wrap">
<div class="limits"><h2 style="font-size:30px">What it doesn&rsquo;t do (yet)</h2>
<ul class="ticks" style="margin-top:16px"><li>No built-in card payments. Invoices show what&rsquo;s due; owners pay the way they do today.</li><li>No SMS or WhatsApp messages. Updates go by email.</li><li>One admin PIN, no separate staff logins.</li><li>A free Gmail account sends about 100 emails a day. Google Workspace raises that limit.</li></ul>
<p style="margin-top:16px">Need more? Custom work starts at $300, and full web apps with logins and payments start at $2k. <a href="/book?tool=owner-tenant-portal">Tell us what you need.</a></p></div>
</div></section>

<section id="pricing" style="padding-top:0"><div class="wrap">
<div class="sec-head"><h2>Pricing</h2><p>One-time prices in USD. No monthly software fees.</p></div>
{PRICES.replace('href="/tools/">Choose a tool', 'href="/tools/owner-tenant-portal/buy">Get the template')}
</div></section>

<section id="faq" style="padding-top:0"><div class="wrap prose">
<h2 style="font-size:36px;margin-top:0">Questions</h2>
<details><summary>Are there monthly fees?</summary><p>No. The tool runs on your own Google account (Sheets, Drive and Gmail), so there&rsquo;s nothing to subscribe to. You pay once for the template or the setup.</p></details>
<details><summary>Whose Google account does it run on?</summary><p>Yours. You make a copy in your own Google account, and the portal runs from there. A free Gmail account works; Google Workspace works too.</p></details>
<details><summary>Who owns the data?</summary><p>You do. Everything is stored in your Google Sheet and your Google Drive. We don&rsquo;t keep a copy.</p></details>
<details><summary>Do owners need an app or a password?</summary><p>No. Each owner gets a private link that opens in any browser. You can replace a link at any time if it&rsquo;s shared by mistake.</p></details>
<details><summary>How many emails can it send?</summary><p>A free Gmail account can send about 100 emails a day. Google Workspace accounts can send more.</p></details>
<details><summary>How long does setup take?</summary><p>With the template and guide, most people are running within an afternoon. If we set it up for you, it takes about 2 to 3 working days after we get your details.</p></details>
<details><summary>Can it be changed later?</summary><p>Yes. Your copy is yours to edit. We can also add features or rebuild it as a full web app when you outgrow it.</p></details>
</div></section>

<section style="padding-top:0"><div class="wrap">
<div class="cta"><div><h2 style="font-size:32px">Ready when you are</h2><p>Get the template for $100, or book a 15-minute call about having it set up for you.</p></div>
<div class="row"><a class="btn btn-red" href="/tools/owner-tenant-portal/buy">Get the template</a><a class="btn btn-line" href="/book?tool=owner-tenant-portal">Book a call</a></div></div>
</div></section>
</main>'''
    return page('/tools/owner-tenant-portal/', 'Owner & Tenant Portal for property managers | Pocketools Business',
                'One private link per owner: repair progress, quotes to sign, invoices, documents and messages. Runs on your own Google account. Template $100.', body)


def buy_page():
    body = f'''<main id="main"><div class="wrap page-hero">
<p class="eyebrow" style="font-size:13px;color:var(--red-dark);margin:0">Owner &amp; Tenant Portal &middot; Template $100</p>
<h1 style="margin-top:12px">Get your copy</h1>
<p>Enter your details and we&rsquo;ll email you a secure Gumroad checkout link. Once you&rsquo;ve paid, a second email brings your copy link, your licence key and the setup steps.</p>
</div>
<section style="padding-top:8px"><div class="wrap">
<div class="grid g2" style="align-items:start">
<form class="lead stack" data-ok="Check your inbox: your checkout link is on its way.">
<div class="field"><label for="buy-name">Your name</label><input id="buy-name" name="name" autocomplete="name" required></div>
<div class="field"><label for="buy-email">Email</label><input id="buy-email" type="email" name="email" autocomplete="email" required></div>
<div class="field"><label for="buy-company">Business name</label><input id="buy-company" name="company" autocomplete="organization"></div>
<input type="hidden" name="tool" value="owner-tenant-portal"><input type="hidden" name="niche" value="property-management"><input type="hidden" name="intent" value="buy">
<label class="check"><input type="checkbox" name="consent" value="yes"> Send me the weekly tool drop and occasional offers from Pocketools. Unsubscribe any time.</label>
<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<div><button class="btn btn-red" type="submit">Email me the checkout link</button></div>
<div class="form-msg" role="status" aria-live="polite"></div>
<p class="note">One-time price in USD. Payment is handled by Gumroad. <a href="/privacy">Privacy</a></p>
</form>
<div class="card"><h3>What happens next</h3>
<ol style="margin:12px 0 0;padding-left:20px;color:var(--muted)"><li>You get the checkout link by email.</li><li>You pay $100 on Gumroad.</li><li>Your copy link, licence key and setup steps arrive by email.</li><li>Copy it to your Google account and send your owners their links.</li></ol>
<p style="margin-top:14px">Rather have it set up for you? <a href="/book?tool=owner-tenant-portal&amp;plan=setup">Book a call</a>.</p></div>
</div>
</div></section></main>'''
    return page('/tools/owner-tenant-portal/buy', 'Get the Owner & Tenant Portal | Pocketools Business',
                'Get the Owner & Tenant Portal template for $100. Your checkout link arrives by email.', body, dark_header=False, noindex=True)


def tools_index():
    cards = []
    for t in TOOLS:
        live = t['status'] in ('live', 'preview')
        pill = ('<span class="pill">Live</span>' if t['status'] == 'live' else
                f'<span class="pill">Launching {t["date"]}</span>' if live else '<span class="pill grey">Coming soon</span>')
        cta = (f'<a class="card-link" href="/tools/{t["slug"]}/">See the tool</a>' if live
               else '<a class="card-link" href="#notify">Get notified</a>')
        cards.append(f'<div class="card{" now" if live else ""}"><div class="row" style="justify-content:space-between;align-items:center"><span class="num">{t["drop"]}</span>{pill}</div>'
                     f'<div class="meta" style="margin-top:6px">{t["trade"]} &middot; {t["date"]}</div><h3 style="margin-top:6px">{t["name"]}</h3><p>{t["blurb"]}</p>{cta}</div>')
    body = f'''<main id="main"><div class="wrap page-hero"><h1>The tool library</h1><p>One new tool every Monday, each built for one trade. Every tool runs on your own Google account.</p></div>
<section style="padding-top:16px"><div class="wrap"><div class="grid g2">{''.join(cards)}</div></div></section>
<section id="notify" style="padding-top:0"><div class="wrap"><div class="cta"><div><h2 style="font-size:32px">Hear when your trade&rsquo;s tool drops</h2><p>One email a week. Tell us your trade on a call if it isn&rsquo;t listed yet.</p></div>
{lead_form(niche="newsletter", button="Notify me", ok="You're on the list. See you Monday.")}</div></div></section></main>'''
    return page('/tools/', 'Tool library | Pocketools Business',
                'Google-powered tools for property managers, remodelers, accounting firms and clinics. A new tool every Monday.', body, dark_header=False)


def pricing():
    body = f'''<main id="main"><div class="wrap page-hero"><h1>Simple, one-time pricing</h1><p>Start with the template, or have it set up for you. Every tool runs on your own Google account, so there are no monthly software fees.</p></div>
<section style="padding-top:16px"><div class="wrap">{PRICES}</div></section>
<section style="padding-top:0"><div class="wrap prose">
<h2 style="font-size:36px;margin-top:0">How buying works</h2>
<details open><summary>How do I pay?</summary><p>Templates are sold through Gumroad, which handles the checkout and sends your receipt. Setup and custom work are quoted after a short call.</p></details>
<details><summary>What happens after I buy the template?</summary><p>Your receipt email has a link to your content page with the copy link and the setup guide. Copy it to your Google account and follow the guide.</p></details>
<details><summary>What decides the setup price?</summary><p>How much we change: branding and wording only is at the low end; importing your data, extra emails or new fields move it up. You get a fixed quote before we start.</p></details>
<details><summary>Can I upgrade from the template later?</summary><p>Yes. Buy the template now and add setup or a full-stack upgrade whenever you need it.</p></details>
</div></section></main>'''
    return page('/pricing', 'Pricing | Pocketools Business',
                'Templates $100. Setup and customization $300 to $1,000. Full-stack upgrades from $2k. One-time prices, no monthly software fees.', body, dark_header=False)


def book():
    opts = ''.join(f'<option value="{t["slug"]}">{t["name"]}</option>' for t in TOOLS)
    body = f'''<main id="main"><div class="wrap page-hero"><h1>Book a 15-minute call</h1><p>Tell us a little about your business. We reply within one working day with a time that suits you.</p></div>
<section style="padding-top:8px"><div class="wrap">
<form class="lead stack" data-ok="Thanks! We'll reply within one working day.">
<div class="field"><label for="b-name">Your name</label><input id="b-name" name="name" autocomplete="name" required></div>
<div class="field"><label for="b-email">Email</label><input id="b-email" type="email" name="email" autocomplete="email" required></div>
<div class="field"><label for="b-company">Business name</label><input id="b-company" name="company" autocomplete="organization"></div>
<div class="field"><label for="b-tool">Which tool?</label><select id="b-tool" name="tool"><option value="">Not sure yet</option>{opts}<option value="custom">Something custom</option></select></div>
<div class="field"><label for="b-msg">What would you like it to do?</label><textarea id="b-msg" name="message"></textarea></div>
<input type="hidden" name="niche" value="call-request">
<label class="check"><input type="checkbox" name="consent" value="yes"> Send me the weekly tool drop and occasional offers from Pocketools. Unsubscribe any time.</label>
<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<div><button class="btn btn-red" type="submit">Request a call</button></div>
<div class="form-msg" role="status" aria-live="polite"></div>
</form>
<script>(function(){{var p=new URLSearchParams(location.search),t=p.get('tool'),s=document.getElementById('b-tool');if(t&&s)s.value=t;var pl=p.get('plan'),m=document.getElementById('b-msg');if(pl&&m&&!m.value)m.value=pl==='fullstack'?'I am interested in a full-stack upgrade.':'I would like help with setup and customization.';}})();</script>
</div></section></main>'''
    return page('/book', 'Book a call | Pocketools Business', 'Book a 15-minute call about setup, customization or a custom build.', body, dark_header=False)


def about():
    body = '''<main id="main"><div class="wrap page-hero"><h1>Who builds these tools</h1></div>
<section style="padding-top:8px"><div class="wrap prose">
<p>I&rsquo;m Fahim Feroz Ali, and Pocketools is how I package the tools I build for small businesses. Each Monday I release one tool for one trade: property managers, remodelers, accounting firms, clinics and more.</p>
<h2>Why Google</h2>
<p>Most small businesses already live in Gmail and Google Sheets. Building on top of them means no new logins for your team, no monthly software fees and your data stays in your own account. When a business outgrows Sheets, I rebuild the tool as a full web app.</p>
<h2>What I&rsquo;m honest about</h2>
<p>These tools are simple on purpose. They don&rsquo;t take card payments, send texts or support many staff logins out of the box. Each tool page lists its limits, and the screenshots use fictional companies with sample data.</p>
<p><a class="btn btn-red" href="/book">Book a call</a> <a class="btn btn-line" href="https://www.linkedin.com/in/fahimferozali" rel="noopener">Message me on LinkedIn</a></p>
</div></section></main>'''
    return page('/about', 'About | Pocketools Business', 'Fahim Feroz Ali with Pocketools: small business tools built on Google Sheets, Drive and Gmail.', body, dark_header=False)


def legal(kind):
    if kind == 'privacy':
        title, text = 'Privacy', '''<p>Updated December 17, 2026.</p>
<h2>What we collect</h2><p>When you fill in a form on this site, we receive what you type (such as your name, email, business name and message), the page you were on and how you found us (for example a LinkedIn post).</p>
<h2>How we use it</h2><p>To reply to you, send the checkout link or tool you asked for, and send the weekly drop email if you signed up. We don&rsquo;t sell or share your details.</p>
<h2>Where it&rsquo;s stored</h2><p>In a private Google Sheet and Gmail account used by Pocketools. Purchases are handled by Gumroad under its own privacy policy.</p>
<h2>Marketing emails</h2><p>If you subscribe to the weekly drop, or tick the box on a form, we add your email to our marketing list and send you new tools and occasional offers. We record when you agreed.</p>
<h2>Your choices</h2><p>Every email has a way to unsubscribe. To see or delete what we hold about you, reply to any email from us or use the <a href="/book">contact form</a>.</p>'''
    else:
        title, text = 'Terms', '''<p>Updated December 17, 2026.</p>
<h2>Templates</h2><p>A template purchase gives you a license to use and change the tool for your own business. You may not resell or share the template itself.</p>
<h2>Setup and custom work</h2><p>Setup and custom builds are quoted before work starts. The quote describes what&rsquo;s included and the delivery time.</p>
<h2>Your Google account</h2><p>The tools run on your Google account and are subject to Google&rsquo;s own limits, such as daily email sending limits. You are responsible for your account and the data you store in it.</p>
<h2>Examples</h2><p>Screenshots, videos and examples on this site use fictional businesses and sample data.</p>
<h2>Refunds</h2><p>If a template doesn&rsquo;t work as described, contact us within 14 days and we&rsquo;ll fix it or refund you.</p>'''
    body = f'<main id="main"><div class="wrap page-hero"><h1>{title}</h1></div><section style="padding-top:8px"><div class="wrap prose">{text}</div></section></main>'
    return page('/' + kind, f'{title} | Pocketools Business', f'{title} for business.getpocketools.com.', body, dark_header=False)


def not_found():
    body = '<main id="main"><div class="wrap page-hero"><h1>Page not found</h1><p>That page doesn&rsquo;t exist. Try the <a href="/tools/">tool library</a> or the <a href="/">home page</a>.</p></div></main>'
    return page('/404', 'Not found | Pocketools Business', 'Page not found.', body, dark_header=False, noindex=True)


PAGES = {
    'index.html': home, 'tools/index.html': tools_index, 'tools/owner-tenant-portal/index.html': portal,
    'tools/owner-tenant-portal/buy.html': buy_page, 'pricing.html': pricing, 'book.html': book,
    'about.html': about, 'privacy.html': lambda: legal('privacy'), 'terms.html': lambda: legal('terms'),
    '404.html': not_found,
}

SITEMAP = ['/', '/tools/', '/tools/owner-tenant-portal/', '/pricing', '/book', '/about', '/privacy', '/terms']


def main():
    bad = []
    for t in TOOLS:
        if t['status'] == 'live' and not t.get('gumroad', '').startswith('https://'):
            bad.append(f"{t['slug']}: status is live but there is no published Gumroad link (launch rule)")
    for rel, fn in PAGES.items():
        out = SITE / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        doc = fn()
        text = re.sub(r'<[^>]+>', ' ', doc)
        if '\u2013' in doc or '\u2014' in doc:
            bad.append(f'{rel}: long dash')
        if re.search(r'etsy|fiverr|upwork', doc, re.I):
            bad.append(f'{rel}: marketplace mention')
        for m in re.finditer(r'(?:src|href)="(/[^"#?]*)"', doc):
            p = m.group(1)
            if p.startswith('/api/'):
                continue
            target = SITE / p.lstrip('/')
            cands = [target, target.with_suffix('.html'), target / 'index.html', SITE / (p.strip('/') + '.html')]
            if not any(c.exists() for c in cands) and p.strip('/') + '.html' not in PAGES and p.strip('/') + '/index.html' not in PAGES and (p.strip('/') or 'index') + '.html' not in PAGES:
                bad.append(f'{rel}: missing {p}')
        out.write_text(doc, encoding='utf-8')
    urls = ''.join(f'<url><loc>{DOMAIN}{u}</loc></url>' for u in SITEMAP)
    (SITE / 'sitemap.xml').write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n')
    # Product feed for the "More products" panel inside every Pocketools template.
    feed = [{'slug': t['slug'], 'name': html.unescape(t['name']), 'trade': t['trade'], 'blurb': t['blurb'],
             'status': t['status'], 'date': t['date'],
             'url': f"{DOMAIN}/tools/{t['slug']}/" if t['status'] != 'soon' else f'{DOMAIN}/tools/'}
            for t in TOOLS]
    (SITE / 'products.json').write_text(json.dumps({'updated': 'build', 'products': feed}, indent=1) + '\n')
    if bad:
        print('BUILD PROBLEMS:\n  ' + '\n  '.join(sorted(set(bad))))
        sys.exit(1)
    print(f'Built {len(PAGES)} pages into {SITE}')


if __name__ == '__main__':
    main()
