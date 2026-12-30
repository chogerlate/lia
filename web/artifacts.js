"use strict";

const viewer = document.querySelector("#viewer");
const picker = document.querySelector("#open-file");
const formats = {
  Image: ["jpg", "jpeg", "png", "webp", "avif", "gif", "bmp", "tif", "tiff"],
  PDF: ["pdf"],
  Markdown: ["md", "markdown"],
  Text: ["txt"],
  Video: ["mp4", "m4v", "webm", "mov", "mkv", "avi", "ogv"],
};
const suffix = (name) => name.split(".").pop().toLowerCase();
const fileType = (f) => Object.keys(formats).find((k) => formats[k].includes(suffix(f.name)));
picker.accept = Object.values(formats)
  .flat()
  .map((e) => "." + e)
  .join(",");
picker.onchange = () => {
  const file = picker.files[0];
  picker.value = "";
  if (file) inspectFiles([{ name: file.name, file }]);
};

function repoArtifacts(prs) {
  return prs.flatMap((p) =>
    (p.artifacts || []).map((f) => ({
      ...f,
      source: prContext(p),
      repo: p.repo,
      profile: p.profile,
      ticket: p.ticket,
      title: p.title,
    })),
  );
}

function artifactRow(f) {
  const type = fileType(f);
  const badge =
    type === "Image" && !f.repo
      ? '<img class="thumb" loading="lazy" alt="" src="/artifact/' + esc(f.id) + '">'
      : tile(type === "Image" ? "image" : type === "Video" ? "monitor" : "file-text");
  return row(
    "artifact:" + f.id,
    badge,
    f.name.split("/").pop(),
    f.source,
    count(esc(suffix(f.name).toUpperCase())),
  );
}

function attachments(prs, runs = relatedRuns(prs)) {
  const files = [...runFiles(runs), ...repoArtifacts(prs)];
  return files.length
    ? '<h3 class="section-label">Artifacts ' +
        count(files.length) +
        '</h3><div class="files">' +
        files.map(artifactRow).join("") +
        "</div>"
    : "";
}

function library() {
  return browse(
    "Artifacts",
    [
      ...runFiles(data.submissions),
      ...(data.artifacts || []).map((f) => ({ ...f, source: "Local" })),
      ...repoArtifacts(prList),
    ],
    artifactRow,
    {
      Type: fileType,
      Profile: (f) => f.profile || "Local",
      Repository: (f) => f.repo || "Local",
      Source: (f) => f.source,
    },
    "Source",
    "",
    "Open a file to review it here or configure local evidence in Lia.",
  );
}

function screenshot(src, name) {
  return action(
    "screenshot",
    '<img alt="' + esc(name) + '" src="' + esc(src) + '">',
    "screenshot",
    "Preview " + name,
  );
}

function openArtifact(el) {
  if (el.closest("#rows")) {
    const key = el.closest(".bucket")?.dataset.key;
    const group = resultGroups.get(key ? key.slice(key.indexOf("/") + 1) : "");
    const id = el.dataset.act.split(":")[1];
    return inspectFiles(
      group,
      group.findIndex((f) => f.id === id),
    );
  }
  const buttons = [
    ...el
      .closest(".files, .preview, .print")
      .querySelectorAll('[data-act^="artifact:"], .screenshot'),
  ];
  const files = buttons.map((b) => {
    const image = b.querySelector("img");
    return b.dataset.act === "screenshot"
      ? { name: image.alt, url: image.src }
      : { name: b.title, id: b.dataset.act.split(":")[1] };
  });
  inspectFiles(files, buttons.indexOf(el));
}

async function renderDocument(result, type) {
  if (result.status === 413) throw new RangeError();
  if (!result.ok) throw Error();
  const text = await result.text();
  const doc = document.createElement("article");
  doc.className = "document";
  if (type === "Text") {
    doc.textContent = text;
    doc.style.whiteSpace = "pre-wrap";
  } else {
    await import("/markdown-it.js");
    const md = window.markdownit({ html: false });
    md.validateLink = (href) => /^https?:\/\//i.test(href);
    md.renderer.rules.image = (tokens, i) => esc(tokens[i].content || "Image");
    doc.innerHTML = md.render(text);
    for (const a of doc.querySelectorAll("a")) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
  }
  return doc;
}

function inspectFiles(files, index = 0) {
  viewer.innerHTML = `<header>
    <strong id="file-title" class="ell"></strong>
    <button class="icon" aria-label="Close preview">${icon("x")}</button>
    </header><div class="stage"></div>
    <footer class="flex">
      <div class="flex sequence"><button class="btn" aria-label="Previous file">←</button>
      <span></span><button class="btn" aria-label="Next file">→</button></div>
      <div class="flex controls"></div>
    </footer>`;
  const stage = $("#viewer .stage"),
    controls = $("#viewer .controls");
  const sequence = $("#viewer .sequence");
  const [back, next] = sequence.querySelectorAll("button");
  sequence.hidden = files.length === 1;
  $("#viewer header button").onclick = () => viewer.close();
  let localUrl;
  viewer.onclose = () => {
    if (localUrl) URL.revokeObjectURL(localUrl);
    viewer.querySelector("video")?.pause();
    viewer.replaceChildren();
    viewer.onkeydown = viewer.onclose = null;
  };
  back.onclick = () => showFile(--index);
  next.onclick = () => showFile(++index);
  viewer.onkeydown = (e) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest("video")) return;
    if (e.key === "ArrowLeft") back.click();
    if (e.key === "ArrowRight") next.click();
  };
  function control(label, text, click) {
    const button = document.createElement("button");
    button.className = "btn";
    button.ariaLabel = button.title = label;
    button.textContent = text;
    button.onclick = click;
    controls.append(button);
    return button;
  }
  async function showFile(i, convert = false) {
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = null;
    const f = files[i],
      type = f.url ? "Image" : fileType(f);
    $("#file-title").textContent = $("#file-title").title = f.name;
    back.disabled = i === 0;
    next.disabled = i === files.length - 1;
    sequence.querySelector("span").textContent = i + 1 + " / " + files.length;
    controls.replaceChildren();
    stage.querySelector("video")?.pause();
    const status = document.createElement("span");
    status.role = "status";
    status.textContent = "Opening…";
    stage.replaceChildren(status);
    stage.scrollTo(0, 0);
    const active = () => status.isConnected && viewer.open;
    function fail(message) {
      if (!active()) return;
      stage.replaceChildren(status);
      status.hidden = false;
      status.textContent =
        message || "Preview unavailable. The file may be private, missing or unsupported.";
      controls.replaceChildren();
      control("Retry preview", "Retry", () => showFile(i));
    }
    try {
      if (!type) return fail("Choose an image, PDF, Markdown, text or video file.");
      if (f.file?.size === 0) return fail("This file is empty.");
      let url = f.url || "/artifact/" + f.id;
      if (type === "Markdown" || type === "Text") {
        if (f.file?.size > 1024 ** 2) throw new RangeError();
        const doc = await renderDocument(f.file ? new Response(f.file) : await fetch(url), type);
        if (active()) stage.replaceChildren(doc);
        return;
      }
      if (convert) status.textContent = "Converting locally…";
      if (f.file && (type === "PDF" || convert)) {
        if (f.file.size > 128 * 1024 ** 2) return fail("Local conversion is limited to 128 MB.");
        const result = await fetch("/api/preview/" + suffix(f.name), {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: f.file,
        });
        if (!result.ok) throw Error();
        url = "/artifact/" + (await result.json());
        if (!active()) return;
      } else if (f.file) {
        localUrl = URL.createObjectURL(f.file);
        url = localUrl;
      }
      function fallback() {
        if (!active()) return;
        if (convert || type === "PDF" || f.url) return fail();
        showFile(i, true);
      }
      if (type === "Video") {
        const video = document.createElement("video");
        video.controls = video.playsInline = true;
        video.preload = "metadata";
        video.onloadedmetadata = () => {
          status.hidden = true;
          video.hidden = false;
        };
        video.onerror = fallback;
        video.hidden = true;
        stage.append(video);
        video.src = convert ? url + "/video" : url;
        return;
      }
      const image = new Image();
      image.alt = f.name;
      image.onload = () => {
        status.hidden = true;
        image.hidden = false;
      };
      image.onerror = fallback;
      image.hidden = true;
      stage.append(image);
      if (type === "PDF") {
        const result = await fetch(url + "/pages");
        if (!result.ok) throw Error();
        const pages = await result.json();
        if (!active()) return;
        let current = 1;
        const prevPage = control("Previous page", "‹", () => loadPage(--current));
        const counter = document.createElement("span");
        controls.append(counter);
        const nextPage = control("Next page", "›", () => loadPage(++current));
        function loadPage(number) {
          prevPage.disabled = number === 1;
          nextPage.disabled = number === pages;
          counter.textContent = "Page " + number + " / " + pages;
          image.hidden = true;
          status.hidden = false;
          stage.scrollTo(0, 0);
          image.src = url + "/page/" + number;
        }
        loadPage(1);
      } else image.src = convert ? url + "/image" : url;
      const zoom = control("Toggle zoom", "Zoom in", () => {
        zoom.textContent = image.classList.toggle("zoom") ? "Fit" : "Zoom in";
      });
    } catch (e) {
      fail(e instanceof RangeError ? "Text previews are limited to 1 MB." : "");
    }
  }
  viewer.showModal();
  showFile(index);
}
