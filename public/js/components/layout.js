import { Component, html, link } from "../core.js";
import { accountHint } from "../lib/account-hint.js";
import { watchSignOut } from "../lib/sign-out.js";
import { personIcon, profilePhoto } from "./person-icon.js";

const url = (href) => (/^(https?:|mailto:|tel:|\/)/.test(href) ? href : link(href));

// Shown in the menu. Without an account in this browser it offers both forms.
const accountLinks = ({ href, label, signIn, signUp, signOut }, hint) =>
  hint ? html`<a href="${link(href)}">${label}</a><button type="button" data-sign-out>${signOut}</button><span role="alert"></span>` : html`<a href="${link(`${href}#sign-in`)}">${signIn}</a><a href="${link(`${href}#sign-up`)}">${signUp}</a>`;

// <fx-header data-from="site">  A floating wordmark and a Menu button.
// The menu is a full-screen overlay at every screen size, so the page
// itself stays clear for the photographs.
export class SiteHeader extends Component {
  static tag = "fx-header";

  render(s) {
    return html`
      <header class="site-head">
        <a class="wordmark" href="${link("")}" aria-label="${s.name}, home">
          <span class="wordmark-name">${s.brand}</span>
          <span class="wordmark-tag">${s.tagline}</span>
        </a>
        <button class="menu-btn" type="button" aria-expanded="false" aria-controls="site-nav">
          <span class="menu-text">Menu</span>
          <span class="menu-icon" aria-hidden="true"><i></i><i></i></span>
        </button>
        <nav class="site-nav" id="site-nav" aria-label="Main">
          <ul>${s.nav.map((n) => html`<li><a href="${link(n.href)}">${n.label}</a></li>`)}</ul>
          <a class="btn" href="${link(s.cta.href)}">${s.cta.label}</a>
          <p class="nav-account-links">${accountLinks(s.account)}</p>
          <img class="menu-fox" src="${link("img/fox.webp")}" alt="" aria-hidden="true" width="400" height="400" />
        </nav>
        <a class="account-link" href="${link(s.account.href)}" aria-label="${s.account.label}">${personIcon}</a>
      </header>
    `;
  }

  afterRender() {
    this.button = this.querySelector(".menu-btn");
    this.label = this.querySelector(".menu-text");
    this.button.addEventListener("click", () => this.toggle());
    this.querySelector(".site-nav").addEventListener("click", (e) => e.target.closest("a") && this.close());
    this.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.isOpen) {
        this.close();
        this.button.focus();
      }
    });
    document.addEventListener("account-hint", () => this.updateAccount());
    if (accountHint()) this.updateAccount();
    watchSignOut(this.querySelector(".nav-account-links"), () => this.close());
    // Clear over the hero, solid once the page scrolls.
    const head = this.querySelector(".site-head");
    const onScroll = () => head.classList.toggle("is-solid", window.scrollY > 40);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  // After signing in or out, or changing the photo. The build writes the signed-out header.
  updateAccount() {
    const hint = accountHint();
    const picture = this.querySelector(".account-link");
    picture.innerHTML = String(hint?.photo ? profilePhoto(hint.photo) : personIcon);
    // A photo that is gone (signed out elsewhere) falls back to the outline.
    picture.querySelector("img")?.addEventListener("error", () => (picture.innerHTML = String(personIcon)));
    this.querySelector(".nav-account-links").innerHTML = String(accountLinks(this.data.account, hint));
  }

  get isOpen() {
    return this.classList.contains("is-open");
  }

  toggle() {
    const open = !this.isOpen;
    this.classList.toggle("is-open", open);
    document.body.classList.toggle("menu-open", open);
    this.button.setAttribute("aria-expanded", String(open));
    this.label.textContent = open ? "Close" : "Menu";
  }

  close() {
    if (this.isOpen) this.toggle();
  }
}

// <fx-footer data-from="site">
export class SiteFooter extends Component {
  static tag = "fx-footer";

  render(s) {
    return html`
      <footer class="site-foot">
        <p class="foot-mark" aria-hidden="true">${s.brand}</p>
        <div class="foot-row">
          <p class="foot-name">${s.name}</p>
          <ul class="foot-links">${s.links.map((l) => html`<li><a href="${url(l.href)}"${/^https?:/.test(l.href) ? html` rel="noopener" target="_blank"` : ""}>${l.label}</a></li>`)}</ul>
        </div>
        <p class="foot-note"><button class="calm-btn" type="button" aria-pressed="false">Calm mode: off</button></p>
        <p class="foot-note">&copy; ${new Date().getFullYear()} ${s.name}. ${s.footnote}</p>
      </footer>
    `;
  }
}
