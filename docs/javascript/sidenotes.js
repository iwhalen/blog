// Copy footnotes into the right margin, aligned with their references.
function layoutSidenotes() {
  const article = document.querySelector(".md-content__inner");
  if (!article || !article.querySelector(".footnote")) return;

  article.querySelector(".sidenotes")?.remove();
  const box = document.createElement("div");
  box.className = "sidenotes";
  article.appendChild(box);
  document.body.classList.add("has-sidenotes");

  const top0 = article.getBoundingClientRect().top;
  let minTop = 0;
  article.querySelectorAll("sup[id^='fnref'] a.footnote-ref").forEach((ref) => {
    const fn = document.getElementById(ref.getAttribute("href").slice(1));
    if (!fn) return;
    const note = document.createElement("div");
    note.className = "sidenote";
    note.innerHTML = fn.innerHTML;
    note.querySelectorAll(".footnote-backref").forEach((a) => a.remove());
    (note.querySelector("p") || note).insertAdjacentHTML("afterbegin", `<sup>${ref.textContent}</sup> `);
    box.appendChild(note);
    const top = Math.max(ref.getBoundingClientRect().top - top0, minTop);
    note.style.top = `${top}px`;
    minTop = top + note.offsetHeight + 12;
  });

  // Sidenotes are absolutely positioned, so stretch the article to contain
  // the last one; otherwise a long final note overruns the footer.
  article.style.minHeight = "";
  if (getComputedStyle(box).display !== "none" && minTop > article.offsetHeight) {
    article.style.minHeight = `${minTop}px`;
  }
}

window.addEventListener("load", layoutSidenotes);
window.addEventListener("resize", layoutSidenotes);
