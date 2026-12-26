const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = require("../public/app.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");

function mapOverlayVisualPointToUnrotatedPdf(u, v, placement) {
  const rad = (placement.rotateDegrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = u * placement.width;
  const ly = (1 - v) * placement.height;
  return {
    x: placement.x + lx * cos - ly * sin,
    y: placement.y + lx * sin + ly * cos,
  };
}

function unrotatedPdfToViewerVisualNormalized(pdfX, pdfY, pageWidth, pageHeight, rotationAngle, ox = 0, oy = 0) {
  const rx = pdfX - ox;
  const ry = pdfY - oy;
  const rot = app.normalizeRotationDegrees(rotationAngle);
  if (rot === 0) {
    return { u: rx / pageWidth, v: 1 - ry / pageHeight };
  }
  if (rot === 90) {
    return { u: ry / pageHeight, v: rx / pageWidth };
  }
  if (rot === 180) {
    return { u: 1 - rx / pageWidth, v: ry / pageHeight };
  }
  // 270 CW (90 CCW)
  return { u: 1 - ry / pageHeight, v: 1 - rx / pageWidth };
}

test("security headers, strict CSP, verified SRI hashes, and public/ layout", () => {
  const headers = fs.readFileSync(path.join(PUBLIC_DIR, "_headers"), "utf8");
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /Referrer-Policy:\s*strict-origin-when-cross-origin/);
  assert.match(headers, /Permissions-Policy:/);
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /script-src 'self' https:\/\/cdnjs\.cloudflare\.com/);
  assert.match(headers, /worker-src 'self' blob: https:\/\/cdnjs\.cloudflare\.com/);
  assert.match(headers, /img-src 'self' data: blob:/);
  assert.match(headers, /style-src 'self';/);
  assert.doesNotMatch(headers, /unsafe-inline/i, "CSP must not allow unsafe-inline");
  assert.match(headers, /connect-src 'self' https:\/\/cdnjs\.cloudflare\.com blob: data:/);

  const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  assert.match(
    html,
    /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js\/3\.11\.174\/pdf\.min\.js" integrity="sha384-\/1qUCSGwTur9vjf\/z9lmu\/eCUYbpOTgSjmpbMQZ1\/CtX2v\/WcAIKqRv\+U1DUCG6e" crossorigin="anonymous" referrerpolicy="no-referrer"><\/script>/
  );
  assert.match(
    html,
    /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/pdf-lib\/1\.17\.1\/pdf-lib\.min\.js" integrity="sha384-weMABwrltA6jWR8DDe9Jp5blk\+tZQh7ugpCsF3JwSA53WZM9\/14PjS5LAJNHNjAI" crossorigin="anonymous" referrerpolicy="no-referrer"><\/script>/
  );
  assert.doesNotMatch(html, /\sstyle=/i, "index.html must not contain inline style attributes");
  assert.doesNotMatch(html, /<style\b/i, "index.html must not contain inline style elements");

  const appSource = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
  assert.match(appSource, /isEvalSupported:\s*false/);
  assert.doesNotMatch(appSource, /setAttribute\(\s*["']style["']/i, "app.js must not set inline style attributes");
  assert.doesNotMatch(appSource, /\.cssText\s*=/i, "app.js must not assign style.cssText");

  const notFoundHtml = fs.readFileSync(path.join(PUBLIC_DIR, "404.html"), "utf8");
  assert.match(notFoundHtml, /<meta name="robots" content="noindex"\s*\/?>/i);
  assert.match(notFoundHtml, /href="\/styles\.css"/);
  assert.match(notFoundHtml, /href="\/favicon\.svg"/);
  assert.match(notFoundHtml, /href="\/"/);
  assert.doesNotMatch(notFoundHtml, /\sstyle=/i, "404.html must not contain inline style attributes");
  assert.doesNotMatch(notFoundHtml, /<style\b/i, "404.html must not contain inline style elements");

  for (const filename of ["index.html", "404.html", "app.js", "styles.css", "_headers", "favicon.png", "favicon.svg"]) {
    assert.equal(fs.existsSync(path.join(PUBLIC_DIR, filename)), true, `public/${filename} must exist`);
  }
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, "README.md")), false, "README.md must stay out of public/");
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, "tests")), false, "tests/ must stay out of public/");
  assert.equal(fs.existsSync(path.join(ROOT_DIR, "README.md")), true, "README.md must remain at repo root");
  assert.equal(fs.existsSync(path.join(ROOT_DIR, "tests", "app.test.js")), true, "tests/ must remain at repo root");
});

test("computePageDrawBox scales cleanly on narrow mobile and landscape stages", () => {
  // Narrow mobile stage (280x380) with A4 portrait document
  const mobileBox = app.computePageDrawBox(280, 380, 595, 842);
  assert.ok(mobileBox.width <= 280 && mobileBox.height <= 380);
  assert.ok(Math.abs(mobileBox.width / mobileBox.height - 595 / 842) < 1e-3);
  assert.ok(mobileBox.x >= 0 && mobileBox.y >= 0);

  // Wide landscape document in portrait stage
  const landscapeInPortrait = app.computePageDrawBox(400, 600, 1600, 900);
  assert.equal(landscapeInPortrait.width, 400);
  assert.equal(landscapeInPortrait.height, 225);
  assert.equal(landscapeInPortrait.x, 0);
  assert.equal(landscapeInPortrait.y, 187.5);
});

test("normalized coordinates stay invariant across window resizes and aspect changes", () => {
  const desktopBox = app.computePageDrawBox(900, 600, 595, 842);
  const mobileBox = app.computePageDrawBox(300, 500, 595, 842);

  // User clicks at 75% across, 82% down the desktop rendered page
  const clickX = desktopBox.x + 0.75 * desktopBox.width;
  const clickY = desktopBox.y + 0.82 * desktopBox.height;

  const norm = app.stagePointToPageNormalized(clickX, clickY, desktopBox);
  assert.ok(Math.abs(norm.x - 0.75) < 1e-9);
  assert.ok(Math.abs(norm.y - 0.82) < 1e-9);

  // Re-projected onto resized mobile stage
  const mobilePt = app.pageNormalizedToStagePoint(norm.x, norm.y, mobileBox);
  assert.ok(Math.abs((mobilePt.x - mobileBox.x) / mobileBox.width - 0.75) < 1e-9);
  assert.ok(Math.abs((mobilePt.y - mobileBox.y) / mobileBox.height - 0.82) < 1e-9);

  // Stroke line width scales proportionally to page width
  const stroke = { color: "#101820", size: 4, refWidth: desktopBox.width, points: [norm] };
  const mobileStrokeWidth = app.computeStrokeLineWidth(stroke, mobileBox.width);
  assert.ok(Math.abs(mobileStrokeWidth - 4 * (mobileBox.width / desktopBox.width)) < 1e-9);
});

test("computeSignatureImageBox preserves aspect ratio relative to pageDrawBox", () => {
  const landscapePage = { x: 0, y: 50, width: 800, height: 400 };
  const placed = app.computeSignatureImageBox(app.INITIAL_SIGNATURE_BOX, landscapePage, 400, 100);
  const renderedWidth = placed.width * landscapePage.width;
  const renderedHeight = placed.height * landscapePage.height;
  assert.ok(Math.abs(renderedWidth / renderedHeight - 4) < 1e-6);
});

test("computeSignatureBounds handles single-tap dots and huge point arrays safely", () => {
  const dotBounds = app.computeSignatureBounds([{ points: [{ x: 0.4, y: 0.6 }] }], null, 0);
  assert.deepEqual(dotBounds, { minX: 0.4, minY: 0.6, maxX: 0.4, maxY: 0.6 });

  const manyPoints = Array.from({ length: 120000 }, (_, i) => ({
    x: 0.1 + (i / 120000) * 0.5,
    y: 0.2 + ((i % 100) / 100) * 0.3,
  }));
  const largeBounds = app.computeSignatureBounds([{ points: manyPoints }], null, 0);
  assert.ok(Math.abs(largeBounds.minX - 0.1) < 1e-6);
  assert.ok(Math.abs(largeBounds.maxX - 0.6) < 1e-4);
});

test("computeMoveHandleStagePosition stays inside narrow stage bounds", () => {
  const pageBox = { x: 0, y: 0, width: 260, height: 360 };
  const bounds = { minX: 0.01, minY: 0.01, maxX: 0.2, maxY: 0.1 };
  const pos = app.computeMoveHandleStagePosition(bounds, pageBox, 260, 360);
  assert.ok(pos.x >= 20 && pos.x <= 240);
  assert.ok(pos.y >= 15 && pos.y <= 345);
  assert.ok(pos.leftPercent >= 0 && pos.leftPercent <= 100);
  assert.ok(pos.topPercent >= 0 && pos.topPercent <= 100);
});

test("computePdfOverlayPlacement maps visual signature points accurately for all /Rotate angles", () => {
  const pageWidth = 595;
  const pageHeight = 842;
  const testAngles = [0, 90, 180, 270, -90, 450];
  const samplePoints = [
    { u: 0, v: 0 },
    { u: 1, v: 0 },
    { u: 0, v: 1 },
    { u: 1, v: 1 },
    { u: 0.17, v: 0.73 },
    { u: 0.82, v: 0.24 },
  ];

  for (const angle of testAngles) {
    for (const [ox, oy] of [
      [0, 0],
      [20, 35],
    ]) {
      const placement = app.computePdfOverlayPlacement(pageWidth, pageHeight, angle, ox, oy);
      for (const { u, v } of samplePoints) {
        const pdfPt = mapOverlayVisualPointToUnrotatedPdf(u, v, placement);
        const viewerVisual = unrotatedPdfToViewerVisualNormalized(
          pdfPt.x,
          pdfPt.y,
          pageWidth,
          pageHeight,
          angle,
          ox,
          oy
        );
        assert.ok(
          Math.abs(viewerVisual.u - u) < 1e-9 && Math.abs(viewerVisual.v - v) < 1e-9,
          `mismatch for angle=${angle} origin=(${ox},${oy}) point=(${u},${v}): got (${viewerVisual.u},${viewerVisual.v})`
        );
      }
    }
  }
});

test("buildSignedPdfBytes embeds 2x+ DPR overlays with rotation-aware drawImage params", async () => {
  const drawCalls = [];
  const overlayRequests = [];

  const makeMockPage = (width, height, angle) => ({
    getSize: () => ({ width, height }),
    getCropBox: () => ({ x: 0, y: 0, width, height }),
    getRotation: () => ({ angle }),
    drawImage: (img, opts) => drawCalls.push({ img, opts }),
  });

  const mockPages = [
    makeMockPage(595, 842, 0),
    makeMockPage(595, 842, 90),
    makeMockPage(595, 842, 270),
  ];

  const mockPDFLib = {
    degrees: (deg) => ({ type: "degrees", angle: deg }),
    PDFDocument: {
      load: async () => ({
        getPages: () => mockPages,
        embedPng: async (buf) => ({ embeddedLen: buf.byteLength }),
        save: async () => new Uint8Array([37, 80, 68, 70]),
      }),
    },
  };

  const pdfSignatures = new Map([
    ["page-2", [{ color: "#101820", size: 4, refWidth: 842, points: [{ x: 0.5, y: 0.5 }] }]],
    ["page-3", [{ color: "#0f5c66", size: 3, refWidth: 842, points: [{ x: 0.2, y: 0.8 }] }]],
  ]);

  const saved = await app.buildSignedPdfBytes({
    pdfBytes: new Uint8Array([1, 2, 3]).buffer,
    pdfSignatures,
    pdfSignatureImages: new Map(),
    PDFLibRef: mockPDFLib,
    devicePixelRatio: 1,
    renderOverlayPngBytes: async (req) => {
      overlayRequests.push(req);
      return new Uint8Array([137, 80, 78, 71]).buffer;
    },
  });

  assert.equal(saved.byteLength, 4);
  assert.equal(drawCalls.length, 2, "unsigned page 1 should be skipped");
  assert.equal(overlayRequests[0].exportScale, 2, "should upgrade 1x DPR to 2x crisp export");
  assert.equal(overlayRequests[0].visualWidth, 842);
  assert.equal(overlayRequests[0].visualHeight, 595);

  assert.deepEqual(drawCalls[0].opts, {
    x: 595,
    y: 0,
    width: 842,
    height: 595,
    rotate: { type: "degrees", angle: 90 },
  });
  assert.deepEqual(drawCalls[1].opts, {
    x: 0,
    y: 842,
    width: 842,
    height: 595,
    rotate: { type: "degrees", angle: 270 },
  });
});

test("validateUploadFile enforces file size limits and formats", () => {
  assert.equal(app.validateUploadFile(null, "document").ok, false);
  assert.equal(app.validateUploadFile({ name: "empty.pdf", type: "application/pdf", size: 0 }, "document").ok, false);
  assert.equal(
    app.validateUploadFile({ name: "huge.pdf", type: "application/pdf", size: app.MAX_PDF_BYTES + 1 }, "document").ok,
    false
  );
  assert.equal(
    app.validateUploadFile({ name: "ok.pdf", type: "application/pdf", size: 1024 }, "document").kind,
    "pdf"
  );
  assert.equal(
    app.validateUploadFile({ name: "huge.png", type: "image/png", size: app.MAX_IMAGE_BYTES + 1 }, "document").ok,
    false
  );
  assert.equal(
    app.validateUploadFile({ name: "scan.webp", type: "image/webp", size: 4096 }, "document").kind,
    "image"
  );
  assert.equal(
    app.validateUploadFile({ name: "malware.exe", type: "application/octet-stream", size: 100 }, "document").ok,
    false
  );
  assert.equal(
    app.validateUploadFile({ name: "contract.pdf", type: "application/pdf", size: 500 }, "signature").ok,
    false
  );
  assert.equal(
    app.validateUploadFile({ name: "sig.png", type: "image/png", size: 500 }, "signature").ok,
    true
  );
});

test("atomic PDF loading, renderToken staleness guard, single-tap dot, and export lock", async () => {
  // Build a minimal DOM mock to run initSignatureApp end-to-end in Node
  const listeners = new Map();
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      toggle: (c, force) => (force === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : force ? set.add(c) : set.delete(c)),
      contains: (c) => set.has(c),
    };
  };

  const makeCtx = () => {
    const ops = [];
    return {
      ops,
      setTransform: () => {},
      clearRect: (...args) => ops.push(["clearRect", ...args]),
      drawImage: (...args) => ops.push(["drawImage", ...args]),
      beginPath: () => ops.push(["beginPath"]),
      arc: (...args) => ops.push(["arc", ...args]),
      fill: () => ops.push(["fill"]),
      moveTo: (...args) => ops.push(["moveTo", ...args]),
      quadraticCurveTo: (...args) => ops.push(["quadraticCurveTo", ...args]),
      lineTo: (...args) => ops.push(["lineTo", ...args]),
      stroke: () => ops.push(["stroke"]),
      save: () => {},
      restore: () => {},
      rect: () => {},
      clip: () => {},
      fillRect: () => {},
    };
  };

  const makeEl = (id, extra = {}) => {
    const elListeners = new Map();
    const attrs = new Map();
    const styles = new Map();
    const el = {
      id,
      value: "",
      disabled: false,
      textContent: "",
      width: 300,
      height: 400,
      classList: makeClassList(extra.classes),
      style: {
        setProperty: (k, v) => styles.set(k, v),
        getPropertyValue: (k) => styles.get(k) || "",
        removeProperty: (k) => styles.delete(k),
      },
      dataset: extra.dataset || {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: extra.rectW || 300, height: extra.rectH || 400 }),
      addEventListener: (type, fn) => {
        if (!elListeners.has(type)) elListeners.set(type, []);
        elListeners.get(type).push(fn);
      },
      dispatch: (type, ev) => {
        for (const fn of elListeners.get(type) || []) fn(ev);
      },
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
      removeAttribute: (k) => attrs.delete(k),
      setPointerCapture: () => {},
      hasPointerCapture: () => true,
      releasePointerCapture: () => {},
      getContext: () => extra.ctx || makeCtx(),
      toBlob: (cb) => cb({ arrayBuffer: async () => new Uint8Array([1, 2]).buffer }),
      click: () => {},
    };
    return el;
  };

  const docCtx = makeCtx();
  const signCtx = makeCtx();
  const elements = new Map([
    ["documentCanvas", makeEl("documentCanvas", { ctx: docCtx })],
    ["signatureCanvas", makeEl("signatureCanvas", { ctx: signCtx })],
    ["documentInput", makeEl("documentInput")],
    ["documentDropZone", makeEl("documentDropZone")],
    ["signatureImportZone", makeEl("signatureImportZone")],
    ["documentName", makeEl("documentName")],
    ["inkColor", makeEl("inkColor")],
    ["inkSize", makeEl("inkSize")],
    ["undoBtn", makeEl("undoBtn")],
    ["redoBtn", makeEl("redoBtn")],
    ["clearBtn", makeEl("clearBtn")],
    ["fitBtn", makeEl("fitBtn")],
    ["downloadSignatureBtn", makeEl("downloadSignatureBtn")],
    ["signatureImportInput", makeEl("signatureImportInput")],
    ["downloadDocumentBtn", makeEl("downloadDocumentBtn")],
    ["signatureMoveHandle", makeEl("signatureMoveHandle", { classes: ["hidden"] })],
    ["strokeStatus", makeEl("strokeStatus")],
    ["appNotice", makeEl("appNotice", { classes: ["hidden"] })],
    ["pageControls", makeEl("pageControls", { classes: ["hidden"] })],
    ["pageIndicator", makeEl("pageIndicator")],
    ["prevPageBtn", makeEl("prevPageBtn")],
    ["nextPageBtn", makeEl("nextPageBtn")],
  ]);
  elements.get("inkColor").value = "#101820";
  elements.get("inkSize").value = "4";
  const stageEl = makeEl("documentStage", { rectW: 300, rectH: 400 });

  const prevWindow = global.window;
  const prevDocument = global.document;
  const prevPdfjs = global.pdfjsLib;
  const prevUrl = global.URL;

  try {
    let page2Resolve;
    const page2RenderPromise = new Promise((r) => {
      page2Resolve = r;
    });
    const renderedPages = [];
    let shouldFailPdf = false;
    let exportCalls = 0;
    let releaseExport;

    const mockPdfDoc = {
      numPages: 3,
      destroy: () => {},
      getPage: async (pageNum) => ({
        getViewport: ({ scale }) =>
          pageNum === 2
            ? { width: 842 * scale, height: 595 * scale }
            : { width: 595 * scale, height: 842 * scale },
        render: () => ({
          cancel: () => {},
          promise:
            pageNum === 2
              ? page2RenderPromise.then(() => renderedPages.push(2))
              : Promise.resolve().then(() => renderedPages.push(pageNum)),
        }),
      }),
    };

    global.pdfjsLib = {
      GlobalWorkerOptions: {},
      getDocument: () => ({
        promise: shouldFailPdf ? Promise.reject(new Error("Corrupt PDF")) : Promise.resolve(mockPdfDoc),
      }),
    };

    global.window = {
      devicePixelRatio: 2,
      pdfjsLib: global.pdfjsLib,
      PDFLib: {
        degrees: (a) => a,
        PDFDocument: {
          load: async () => {
            exportCalls += 1;
            await new Promise((r) => {
              releaseExport = r;
            });
            return {
              getPages: () => [],
              save: async () => new Uint8Array([37, 80, 68, 70]),
            };
          },
        },
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
    };

    global.document = {
      getElementById: (id) => elements.get(id) || null,
      querySelector: (sel) => (sel === ".document-stage" ? stageEl : null),
      querySelectorAll: () => [],
      createElement: () => makeEl("dynamic"),
    };
    global.URL = {
      createObjectURL: () => "blob:mock",
      revokeObjectURL: () => {},
    };

    const controller = app.initSignatureApp();
    assert.ok(controller);

    // 1. Single-tap dot draws arc+fill and commits stroke; second pointerId is ignored
    const sigCanvas = elements.get("signatureCanvas");
    sigCanvas.dispatch("pointerdown", {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      clientX: 150,
      clientY: 200,
      preventDefault: () => {},
    });
    // Multi-touch second finger should be ignored
    sigCanvas.dispatch("pointermove", {
      pointerId: 2,
      clientX: 20,
      clientY: 20,
      preventDefault: () => {},
    });
    sigCanvas.dispatch("pointerup", {
      pointerId: 1,
      type: "pointerup",
      preventDefault: () => {},
    });
    assert.equal(controller.state.strokes.length, 1);
    assert.equal(controller.state.strokes[0].points.length, 1);
    assert.ok(signCtx.ops.some((op) => op[0] === "arc"));

    // 2. Load valid PDF
    await controller.loadPdfDocument({
      name: "good.pdf",
      type: "application/pdf",
      size: 1024,
      arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer,
    });
    assert.equal(controller.state.mode, "pdf");
    assert.equal(controller.state.pdfPageCount, 3);
    assert.equal(elements.get("documentName").textContent, "good.pdf");

    // 3. Corrupt PDF must NOT wipe current open PDF!
    shouldFailPdf = true;
    await controller.loadPdfDocument({
      name: "corrupt.pdf",
      type: "application/pdf",
      size: 512,
      arrayBuffer: async () => new Uint8Array([0, 1, 2]).buffer,
    });
    assert.equal(controller.state.mode, "pdf");
    assert.equal(controller.state.pdfPageCount, 3);
    assert.equal(elements.get("documentName").textContent, "good.pdf");
    assert.equal(elements.get("appNotice").classList.contains("hidden"), false);

    // 4. Rapid goToPdfPage(2) then goToPdfPage(3): stale page 2 render must NOT draw over page 3
    docCtx.ops.length = 0;
    const nav2 = controller.goToPdfPage(2);
    await Promise.resolve();
    assert.equal(elements.get("signatureImportInput").disabled, true);
    sigCanvas.dispatch("pointerdown", { pointerId: 5, pointerType: "touch", preventDefault() {} });
    assert.equal(controller.state.drawing, false);
    assert.equal(elements.get("downloadDocumentBtn").disabled, true);
    const nav3 = controller.goToPdfPage(3);
    await nav3;
    assert.equal(elements.get("signatureImportInput").disabled, false);
    const drawCountAfterPage3 = docCtx.ops.filter((op) => op[0] === "drawImage").length;
    page2Resolve();
    await nav2;
    const drawCountAfterStalePage2 = docCtx.ops.filter((op) => op[0] === "drawImage").length;
    assert.equal(controller.state.pdfPage, 3);
    assert.equal(drawCountAfterStalePage2, drawCountAfterPage3, "stale page 2 render must not overwrite page 3");

    const getPage = mockPdfDoc.getPage;
    mockPdfDoc.getPage = async () => { throw new Error("Page unavailable"); };
    await controller.goToPdfPage(1);
    sigCanvas.dispatch("pointerdown", { pointerId: 6, pointerType: "touch", preventDefault() {} });
    assert.equal(controller.state.drawing, false);
    assert.equal(elements.get("signatureImportInput").disabled, true);
    mockPdfDoc.getPage = getPage;
    await controller.goToPdfPage(3);
    assert.equal(elements.get("signatureImportInput").disabled, false);

    // 5. Corrupt image must NOT wipe current open PDF!
    const prevFileReader = global.FileReader;
    const prevImage = global.Image;
    try {
      global.FileReader = class MockFileReader {
        readAsDataURL() {
          this.result = "data:image/png;base64,corrupt";
          setTimeout(() => this.onload?.(), 0);
        }
      };
      global.Image = class MockBrokenImage {
        set src(_value) {
          setTimeout(() => this.onerror?.(), 0);
        }
      };

      await controller.loadImageDocument({
        name: "broken.png",
        type: "image/png",
        size: 256,
      });
      assert.equal(controller.state.mode, "pdf", "corrupt image must not wipe open PDF");
      assert.equal(elements.get("documentName").textContent, "good.pdf");
      assert.equal(elements.get("appNotice").classList.contains("hidden"), false);
      let finishDecode;
      global.FileReader = class {
        readAsDataURL() { this.onload(); }
      };
      global.Image = class {
        set src(value) {
          this.width = this.height = 100;
          finishDecode = () => this.onload();
        }
      };
      const pendingImport = controller.importSignatureImage({ name: "ink.png", type: "image/png", size: 256 });
      await controller.goToPdfPage(1);
      await controller.goToPdfPage(3);
      finishDecode();
      await pendingImport;
      assert.equal(controller.state.signatureImage, null, "navigating away invalidates a pending import");
    } finally {
      global.FileReader = prevFileReader;
      global.Image = prevImage;
    }

    // 6. Drag-and-drop zone highlights and drops file
    const dropZone = elements.get("documentDropZone");
    let dragDefaultPrevented = false;
    dropZone.dispatch("dragenter", { preventDefault: () => (dragDefaultPrevented = true) });
    assert.equal(dragDefaultPrevented, true);
    assert.equal(dropZone.classList.contains("is-dragover"), true);
    dropZone.dispatch("dragleave", { preventDefault: () => {} });
    assert.equal(dropZone.classList.contains("is-dragover"), false);

    // 7. Ctrl/Cmd+Z undo and Ctrl/Cmd+Shift+Z redo keyboard shortcuts
    sigCanvas.dispatch("pointerdown", {
      pointerId: 7,
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 120,
      preventDefault: () => {},
    });
    sigCanvas.dispatch("pointerup", {
      pointerId: 7,
      type: "pointerup",
      preventDefault: () => {},
    });
    assert.equal(controller.state.strokes.length, 1);

    const keydownHandlers = listeners.get("keydown") || [];
    for (const fn of keydownHandlers) {
      fn({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: "z", preventDefault: () => {} });
    }
    assert.equal(controller.state.strokes.length, 0);
    assert.equal(controller.state.redo.length, 1);

    for (const fn of keydownHandlers) {
      fn({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, key: "Z", preventDefault: () => {} });
    }
    assert.equal(controller.state.strokes.length, 1);
    assert.equal(controller.state.redo.length, 0);

    // 8. isExporting re-entrancy lock prevents concurrent exports
    const firstExport = controller.exportDocument();
    const secondExport = controller.exportDocument();
    assert.equal(controller.state.isExporting, true);
    assert.equal(elements.get("downloadDocumentBtn").disabled, true);
    assert.equal(elements.get("downloadDocumentBtn").getAttribute("aria-busy"), "true");
    releaseExport();
    await Promise.all([firstExport, secondExport]);
    assert.equal(exportCalls, 1);
    assert.equal(controller.state.isExporting, false);
    assert.equal(elements.get("downloadDocumentBtn").disabled, false);
  } finally {
    global.window = prevWindow;
    global.document = prevDocument;
    global.pdfjsLib = prevPdfjs;
    global.URL = prevUrl;
  }
});

test("buildSignedPdfBytes translates encrypted pdf-lib errors into localized Chinese", async () => {
  const mockPDFLib = {
    degrees: (deg) => deg,
    PDFDocument: {
      load: async () => {
        const err = new Error(
          "Input document to `PDFDocument.load` is encrypted. You can use `PDFDocument.load(..., { ignoreEncryption: true })` if you wish to load the document anyways."
        );
        err.name = "EncryptedPDFError";
        throw err;
      },
    },
  };

  await assert.rejects(
    () =>
      app.buildSignedPdfBytes({
        pdfBytes: new Uint8Array([37, 80, 68, 70]).buffer,
        pdfSignatures: new Map(),
        pdfSignatureImages: new Map(),
        PDFLibRef: mockPDFLib,
        renderOverlayPngBytes: async () => null,
      }),
    (err) => {
      assert.match(err.message, /加密|权限保护/);
      assert.doesNotMatch(err.message, /PDFDocument\.load/);
      return true;
    }
  );
});

test("pointer capture recovery, deferred resize, editing guards, redo clearing, async load vs export, encrypted PDF warning, and download/canvas cleanup", async () => {
  const listeners = new Map();
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      toggle: (c, force) =>
        force === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : force ? set.add(c) : set.delete(c),
      contains: (c) => set.has(c),
    };
  };

  const makeCtx = () => ({
    setTransform: () => {},
    clearRect: () => {},
    drawImage: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    moveTo: () => {},
    quadraticCurveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    save: () => {},
    restore: () => {},
    rect: () => {},
    clip: () => {},
    fillRect: () => {},
  });

  const makeEl = (id, extra = {}) => {
    const elListeners = new Map();
    const attrs = new Map();
    const styles = new Map();
    const capturedPointers = new Set();
    const releasedPointers = [];
    const el = {
      id,
      value: "",
      disabled: false,
      textContent: "",
      width: 300,
      height: 400,
      capturedPointers,
      releasedPointers,
      classList: makeClassList(extra.classes),
      style: {
        setProperty: (k, v) => styles.set(k, v),
        getPropertyValue: (k) => styles.get(k) || "",
        removeProperty: (k) => styles.delete(k),
      },
      dataset: extra.dataset || {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: extra.getRectW ? extra.getRectW() : 300, height: 400 }),
      addEventListener: (type, fn) => {
        if (!elListeners.has(type)) elListeners.set(type, []);
        elListeners.get(type).push(fn);
      },
      dispatch: (type, ev) => {
        for (const fn of elListeners.get(type) || []) fn(ev);
      },
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
      removeAttribute: (k) => attrs.delete(k),
      setPointerCapture: (pid) => capturedPointers.add(pid),
      hasPointerCapture: (pid) => capturedPointers.has(pid),
      releasePointerCapture: (pid) => {
        capturedPointers.delete(pid);
        releasedPointers.push(pid);
      },
      getContext: () => makeCtx(),
      toBlob: (cb) => cb(extra.failBlob ? null : { arrayBuffer: async () => new Uint8Array([1, 2]).buffer }),
      click: extra.onClick || (() => {}),
    };
    return el;
  };

  let stageRectWidth = 300;
  const stageEl = makeEl("documentStage", { getRectW: () => stageRectWidth });
  const elements = new Map([
    ["documentCanvas", makeEl("documentCanvas")],
    ["signatureCanvas", makeEl("signatureCanvas")],
    ["documentInput", makeEl("documentInput")],
    ["documentDropZone", makeEl("documentDropZone")],
    ["signatureImportZone", makeEl("signatureImportZone")],
    ["documentName", makeEl("documentName")],
    ["inkColor", makeEl("inkColor")],
    ["inkSize", makeEl("inkSize")],
    ["undoBtn", makeEl("undoBtn")],
    ["redoBtn", makeEl("redoBtn")],
    ["clearBtn", makeEl("clearBtn")],
    ["fitBtn", makeEl("fitBtn")],
    ["downloadSignatureBtn", makeEl("downloadSignatureBtn")],
    ["signatureImportInput", makeEl("signatureImportInput")],
    ["downloadDocumentBtn", makeEl("downloadDocumentBtn")],
    ["signatureMoveHandle", makeEl("signatureMoveHandle", { classes: ["hidden"] })],
    ["strokeStatus", makeEl("strokeStatus")],
    ["appNotice", makeEl("appNotice", { classes: ["hidden"] })],
    ["pageControls", makeEl("pageControls", { classes: ["hidden"] })],
    ["pageIndicator", makeEl("pageIndicator")],
    ["prevPageBtn", makeEl("prevPageBtn")],
    ["nextPageBtn", makeEl("nextPageBtn")],
  ]);
  elements.get("inkColor").value = "#101820";
  elements.get("inkSize").value = "4";

  const createdCanvases = [];
  const bodyChildren = [];
  const downloadEvents = [];
  let failNextBlob = false;

  const prevWindow = global.window;
  const prevDocument = global.document;
  const prevPdfjs = global.pdfjsLib;
  const prevUrl = global.URL;

  try {
    let nextPdfGetDocResolver = null;
    let encryptedPermissions = null;
    let destroyedSlowDocs = 0;
    let releasePdfExport = null;

    const makeMockPdfDoc = (onDestroy) => ({
      numPages: 1,
      destroy: () => {
        if (onDestroy) onDestroy();
      },
      getPermissions: async () => encryptedPermissions,
      getPage: async () => ({
        getViewport: ({ scale }) => ({ width: 595 * scale, height: 842 * scale }),
        render: () => ({ cancel: () => {}, promise: Promise.resolve() }),
      }),
    });

    global.pdfjsLib = {
      GlobalWorkerOptions: {},
      getDocument: () => ({
        promise: nextPdfGetDocResolver
          ? new Promise((resolve) => {
              nextPdfGetDocResolver(resolve);
            })
          : Promise.resolve(makeMockPdfDoc()),
      }),
    };

    global.window = {
      devicePixelRatio: 1,
      pdfjsLib: global.pdfjsLib,
      PDFLib: {
        degrees: (a) => a,
        PDFDocument: {
          load: async () => {
            if (releasePdfExport) {
              await new Promise((r) => {
                const hook = releasePdfExport;
                releasePdfExport = null;
                hook(r);
              });
            }
            return {
              getPages: () => [],
              save: async () => new Uint8Array([37, 80, 68, 70]),
            };
          },
        },
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
    };

    global.document = {
      body: {
        appendChild: (node) => bodyChildren.push(node),
        removeChild: (node) => {
          const idx = bodyChildren.indexOf(node);
          if (idx >= 0) bodyChildren.splice(idx, 1);
        },
      },
      getElementById: (id) => elements.get(id) || null,
      querySelector: (sel) => (sel === ".document-stage" ? stageEl : null),
      querySelectorAll: () => [],
      createElement: (tag) => {
        if (tag === "a") {
          const anchor = makeEl("anchor", {
            onClick: () => {
              downloadEvents.push({
                attached: bodyChildren.includes(anchor),
                download: anchor.download,
                href: anchor.href,
              });
            },
          });
          return anchor;
        }
        const canvas = makeEl("canvas", { failBlob: failNextBlob });
        failNextBlob = false;
        createdCanvases.push(canvas);
        return canvas;
      },
    };
    global.URL = {
      createObjectURL: () => "blob:mock-download",
      revokeObjectURL: () => {},
    };

    const controller = app.initSignatureApp();
    const sigCanvas = elements.get("signatureCanvas");
    const moveHandle = elements.get("signatureMoveHandle");

    // 1. Draw two strokes, undo one (so redo has 1 stroke), then drag moveHandle -> clears redo & guards editing actions
    for (const [pid, x, y] of [
      [1, 60, 100],
      [2, 280, 350],
    ]) {
      sigCanvas.dispatch("pointerdown", { pointerId: pid, pointerType: "mouse", button: 0, clientX: x, clientY: y, preventDefault() {} });
      sigCanvas.dispatch("pointerup", { pointerId: pid, type: "pointerup", preventDefault() {} });
    }
    elements.get("undoBtn").dispatch("click");
    assert.equal(controller.state.strokes.length, 1);
    assert.equal(controller.state.redo.length, 1);

    moveHandle.dispatch("pointerdown", {
      pointerId: 10,
      pointerType: "mouse",
      button: 0,
      clientX: 60,
      clientY: 100,
      preventDefault() {},
      stopPropagation() {},
    });
    assert.equal(controller.state.movingSignatureBox, true);
    assert.equal(controller.state.redo.length, 0, "moving signature must clear redo stack");

    // Editing/export/reset actions must be no-ops while movingSignatureBox is true
    elements.get("clearBtn").dispatch("click");
    elements.get("undoBtn").dispatch("click");
    elements.get("fitBtn").dispatch("click");
    await controller.exportSignature();
    await controller.exportDocument();
    assert.equal(controller.state.strokes.length, 1);
    assert.equal(downloadEvents.length, 0);

    // Resize during drag must be deferred until interaction ends
    stageRectWidth = 500;
    for (const fn of listeners.get("resize") || []) fn();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(controller.state.movingSignatureBox, true);
    assert.equal(controller.state.pendingResize, true);
    assert.equal(controller.state.stageWidth, 300, "resize must be deferred while dragging");

    // lostpointercapture on signatureMoveHandle must end drag and flush deferred resize
    moveHandle.dispatch("lostpointercapture", { pointerId: 10 });
    assert.equal(controller.state.movingSignatureBox, false);
    assert.equal(controller.state.pendingResize, false);
    assert.equal(controller.state.stageWidth, 500, "deferred resize must run once drag ends");

    // 2. Editing/export/reset guards while drawing, plus deferred resize during drawing
    sigCanvas.dispatch("pointerdown", { pointerId: 11, pointerType: "mouse", button: 0, clientX: 120, clientY: 150, preventDefault() {} });
    assert.equal(controller.state.drawing, true);
    elements.get("clearBtn").dispatch("click");
    elements.get("undoBtn").dispatch("click");
    elements.get("fitBtn").dispatch("click");
    await controller.exportSignature();
    await controller.exportDocument();
    assert.equal(controller.state.drawing, true);
    assert.equal(controller.state.strokes.length, 1);
    assert.equal(downloadEvents.length, 0);

    stageRectWidth = 420;
    for (const fn of listeners.get("resize") || []) fn();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(controller.state.pendingResize, true);
    assert.equal(controller.state.stageWidth, 500);
    sigCanvas.dispatch("pointerup", { pointerId: 11, type: "pointerup", preventDefault() {} });
    assert.equal(controller.state.drawing, false);
    assert.equal(controller.state.pendingResize, false);
    assert.equal(controller.state.stageWidth, 420);

    // 3. exportSignature and exportImageDocument attach/detach <a> on document.body and release canvases in finally
    createdCanvases.length = 0;
    downloadEvents.length = 0;
    await controller.exportSignature();
    assert.equal(downloadEvents.length, 1);
    assert.equal(downloadEvents[0].attached, true);
    assert.equal(downloadEvents[0].download, "signature.png");
    assert.equal(bodyChildren.length, 0);
    assert.equal(createdCanvases.length, 1);
    assert.equal(createdCanvases[0].width, 0);
    assert.equal(createdCanvases[0].height, 0);

    createdCanvases.length = 0;
    downloadEvents.length = 0;
    await controller.exportDocument();
    assert.equal(downloadEvents.length, 1);
    assert.equal(downloadEvents[0].attached, true);
    assert.equal(bodyChildren.length, 0);
    assert.equal(createdCanvases.length, 1);
    assert.equal(createdCanvases[0].width, 0);
    assert.equal(createdCanvases[0].height, 0);

    // Even when toBlob fails, offscreen canvas is still released
    createdCanvases.length = 0;
    failNextBlob = true;
    await controller.exportSignature();
    assert.equal(createdCanvases.length, 1);
    assert.equal(createdCanvases[0].width, 0);
    assert.equal(createdCanvases[0].height, 0);

    // 4. Owner-password-only encrypted PDF shows early warning on load
    encryptedPermissions = [4];
    await controller.loadPdfDocument({
      name: "protected.pdf",
      type: "application/pdf",
      size: 1024,
      arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer,
    });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(controller.state.mode, "pdf");
    assert.equal(elements.get("appNotice").classList.contains("hidden"), false);
    assert.match(elements.get("appNotice").textContent, /加密|权限保护/);
    encryptedPermissions = null;

    // 5. Async PDF load and async image load completing mid-export must be discarded without resetting state
    let resolveSlowPdf;
    nextPdfGetDocResolver = (resolve) => {
      resolveSlowPdf = resolve;
    };
    const slowLoad = controller.loadPdfDocument({
      name: "incoming.pdf",
      type: "application/pdf",
      size: 2048,
      arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer,
    });
    await Promise.resolve();

    const prevFileReader = global.FileReader;
    const prevImage = global.Image;
    let finishSlowImage;
    let slowImageLoad;
    try {
      global.FileReader = class {
        readAsDataURL() {
          this.result = "data:image/png;base64,img";
          this.onload();
        }
      };
      global.Image = class {
        set src(_v) {
          this.naturalWidth = 200;
          this.naturalHeight = 100;
          finishSlowImage = () => this.onload();
        }
      };
      slowImageLoad = controller.loadImageDocument({
        name: "incoming.png",
        type: "image/png",
        size: 512,
      });

      let finishExport;
      releasePdfExport = (resolve) => {
        finishExport = resolve;
      };
      const exportPromise = controller.exportDocument();
      assert.equal(controller.state.isExporting, true);

      // exportSignature must be ignored while isExporting is true
      downloadEvents.length = 0;
      await controller.exportSignature();
      assert.equal(downloadEvents.length, 0);

      resolveSlowPdf(
        makeMockPdfDoc(() => {
          destroyedSlowDocs += 1;
        })
      );
      await slowLoad;
      finishSlowImage();
      await slowImageLoad;
      assert.equal(destroyedSlowDocs, 1, "stale PDF load discarded mid-export must be destroyed");
      assert.equal(controller.state.mode, "pdf");
      assert.equal(elements.get("documentName").textContent, "protected.pdf");

      finishExport();
      await exportPromise;
      assert.equal(controller.state.isExporting, false);
      assert.equal(elements.get("documentName").textContent, "protected.pdf");
    } finally {
      global.FileReader = prevFileReader;
      global.Image = prevImage;
    }

    // 6. resetDocumentState releases active pointer capture when interrupted by a load
    nextPdfGetDocResolver = null;
    sigCanvas.dispatch("pointerdown", { pointerId: 21, pointerType: "mouse", button: 0, clientX: 80, clientY: 90, preventDefault() {} });
    assert.equal(sigCanvas.hasPointerCapture(21), true);
    await controller.loadPdfDocument({
      name: "fresh.pdf",
      type: "application/pdf",
      size: 1024,
      arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer,
    });
    assert.equal(sigCanvas.hasPointerCapture(21), false);
    assert.ok(sigCanvas.releasedPointers.includes(21));
    await new Promise((r) => setTimeout(r, 0));
  } finally {
    global.window = prevWindow;
    global.document = prevDocument;
    global.pdfjsLib = prevPdfjs;
    global.URL = prevUrl;
  }
});
