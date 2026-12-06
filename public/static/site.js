(function () {
  "use strict";

  var toggle = document.querySelector("[data-nav-toggle]");
  var panel = document.querySelector("[data-nav-panel]");
  if (toggle && panel) {
    toggle.addEventListener("click", function () {
      var open = panel.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  /* Color mode: the head script applies the stored/system preference before
     paint; this keeps the toggle in sync and lets the visitor switch it. */
  var root = document.documentElement;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var themeTimer = 0;
  var applyTheme = function (next) {
    if (reduceMotion) {
      root.setAttribute("data-mode", next);
      root.style.colorScheme = next;
      return;
    }
    root.classList.add("theme-transition");
    root.setAttribute("data-mode", next);
    root.style.colorScheme = next;
    window.clearTimeout(themeTimer);
    themeTimer = window.setTimeout(function () {
      root.classList.remove("theme-transition");
    }, 340);
  };
  var themeToggles = document.querySelectorAll("[data-theme-toggle]");
  if (themeToggles.length) {
    var syncTheme = function () {
      var dark = root.getAttribute("data-mode") === "dark";
      themeToggles.forEach(function (button) {
        button.setAttribute("aria-pressed", dark ? "true" : "false");
        button.setAttribute("aria-label", dark ? "切换到浅色模式" : "切换到深色模式");
      });
    };
    syncTheme();
    themeToggles.forEach(function (button) {
      button.addEventListener("click", function () {
        var next = root.getAttribute("data-mode") === "dark" ? "light" : "dark";
        applyTheme(next);
        try { localStorage.setItem("ep-mode", next); } catch (error) {}
        syncTheme();
      });
    });
    var storedMode = null;
    try { storedMode = localStorage.getItem("ep-mode"); } catch (error) {}
    if (!storedMode || storedMode === "system") {
      var scheme = window.matchMedia("(prefers-color-scheme: dark)");
      var onScheme = function (event) {
        var current = null;
        try { current = localStorage.getItem("ep-mode"); } catch (error) {}
        if (current && current !== "system") return;
        applyTheme(event.matches ? "dark" : "light");
        syncTheme();
      };
      if (scheme.addEventListener) scheme.addEventListener("change", onScheme);
      else if (scheme.addListener) scheme.addListener(onScheme);
    }
  }


  /* Home banner: a single configured image stays static, two or more become a
     carousel. Autoplay is skipped for reduced-motion visitors and pauses while
     the banner is hovered or focused. */
  document.querySelectorAll("[data-hero-carousel]").forEach(function (root) {
    var slides = [].slice.call(root.querySelectorAll("[data-hero-slide]"));
    if (slides.length < 2) return;
    var index = 0;
    var timer = 0;
    var paused = false;
    var dots = document.createElement("div");
    dots.className = "hero-dots";
    var buttons = slides.map(function (slide, i) {
      var button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", "切换到第 " + (i + 1) + " 张横幅图片");
      button.addEventListener("click", function () {
        show(i);
        restart();
      });
      dots.appendChild(button);
      return button;
    });
    root.appendChild(dots);
    function show(next) {
      index = (next + slides.length) % slides.length;
      slides.forEach(function (slide, i) {
        var active = i === index;
        slide.classList.toggle("is-active", active);
        slide.setAttribute("aria-hidden", active ? "false" : "true");
        buttons[i].classList.toggle("is-active", active);
        buttons[i].setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
    function restart() {
      if (timer) window.clearInterval(timer);
      if (reduceMotion) return;
      timer = window.setInterval(function () {
        if (!paused) show(index + 1);
      }, 6000);
    }
    root.addEventListener("pointerenter", function () { paused = true; });
    root.addEventListener("pointerleave", function () { paused = false; });
    root.addEventListener("focusin", function () { paused = true; });
    root.addEventListener("focusout", function () { paused = false; });
    show(0);
    restart();
  });

  /* Page transitions: fade content out on internal link clicks, then let the
     next server-rendered page fade in through CSS. */
  if (!reduceMotion) {
    window.addEventListener("pageshow", function () {
      document.body.classList.remove("page-leaving");
    });
    document.addEventListener("click", function (event) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      var link = event.target && event.target.closest ? event.target.closest("a") : null;
      if (!link) return;
      if (link.target && link.target !== "_self") return;
      if (link.hasAttribute("download")) return;
      var href = link.getAttribute("href");
      if (!href) return;
      var url;
      try { url = new URL(href, window.location.href); } catch (error) { return; }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (/\.(?:css|js|json|xml|txt|csv|zip|pdf|png|jpe?g|gif|svg|webp|avif|mp4)$/i.test(url.pathname)) return;
      event.preventDefault();
      document.body.classList.add("page-leaving");
      window.setTimeout(function () {
        window.location.assign(url.href);
      }, 170);
    });
  }

  document.querySelectorAll("[data-copy]").forEach(function (button) {
    button.addEventListener("click", function () {
      var block = button.closest(".code-block");
      var code = block ? block.querySelector("code") : null;
      if (!code) return;
      var text = code.innerText;
      var done = function () {
        button.textContent = "已复制";
        window.setTimeout(function () {
          button.textContent = "复制";
        }, 1600);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done).catch(function () {});
      } else {
        var area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try { document.execCommand("copy"); done(); } catch (e) {}
        document.body.removeChild(area);
      }
    });
  });

  document.querySelectorAll("[data-share-copy]").forEach(function (button) {
    button.addEventListener("click", function () {
      var url = button.getAttribute("data-url") || window.location.href;
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(url).then(function () {
          button.textContent = "已复制";
          window.setTimeout(function () { button.textContent = "复制链接"; }, 1600);
        }).catch(function () {});
      }
    });
  });

  var tocLinks = Array.prototype.slice.call(document.querySelectorAll(".toc a[href^='#'], .p-toc a[href^='#']"));
  if (tocLinks.length && "IntersectionObserver" in window) {
    var map = {};
    tocLinks.forEach(function (link) {
      var id = decodeURIComponent(link.getAttribute("href").slice(1));
      var heading = document.getElementById(id);
      if (heading) map[id] = link;
    });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && map[entry.target.id]) {
          tocLinks.forEach(function (link) { link.classList.remove("is-active"); });
          map[entry.target.id].classList.add("is-active");
        }
      });
    }, { rootMargin: "-80px 0px -70% 0px" });
    Object.keys(map).forEach(function (id) {
      observer.observe(document.getElementById(id));
    });
  }
})();
