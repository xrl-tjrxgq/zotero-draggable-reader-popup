/**
 * Draggable Reader Popup - Zotero 10/11 reader plugin.
 *
 * Adds a grip bar to reader popups and keeps them draggable. Positions are
 * remembered per reader tab and per popup type; double-clicking the grip
 * resets a type.
 *
 * This build avoids relying on injected CSS for layout/movement: the grip and
 * the popup offset are set inline, which also makes it work if the reader
 * document rejects the injected stylesheet.
 */

"use strict";

var ZDRP = {
	id: "draggable-reader-popup@local",
	states: new WeakMap(),
	allStates: new Set(),
	toolbarHandler: null,
	selectionHandler: null,
	readerScanTimer: null,
	logLines: []
};

const STYLE_ID = "zdrp-style";
const BAR_CLASS = "zdrp-dragbar";
const READY_ATTR = "data-zdrp-ready";
const KIND_ATTR = "data-zdrp-kind";
const PIN_ATTR = "data-zdrp-pinned";
const MARGIN = 6;
const DRAG_THRESHOLD = 3;
const LOG_NAME = "draggable-popup.log";

const KIND_BY_CLASS = {
	"selection-popup": "selection",
	"annotation-popup": "annotation",
	"preview-popup": "preview",
	"citation-popup": "citation",
	"reference-popup": "reference",
	"footnote-popup": "footnote"
};

const CSS_TEXT = `
.view-popup[data-zdrp-pinned="1"]::before,
.view-popup[data-zdrp-pinned="1"]::after {
	display: none !important;
}
html.zdrp-dragging,
html.zdrp-dragging * {
	cursor: grabbing !important;
}
html.zdrp-armed,
html.zdrp-armed * {
	-moz-user-select: none !important;
	user-select: none !important;
}
`;

function log(message) {
	try {
		Zotero.debug("[DraggableReaderPopup] " + message);
	}
	catch (e) {
		// ignore
	}
	try {
		let enabled = false;
		try {
			enabled = Zotero.Prefs.get(
				"draggableReaderPopup.debug", true
			) === true;
		}
		catch (e) {
			enabled = false;
		}
		if (!enabled) {
			return;
		}

		let line = new Date().toISOString().replace("T", " ").slice(0, 23)
			+ " " + message;
		ZDRP.logLines.push(line);
		if (ZDRP.logLines.length > 500) {
			ZDRP.logLines.splice(0, ZDRP.logLines.length - 500);
		}

		let dir = null;
		try {
			dir = Zotero.DataDirectory.dir;
		}
		catch (e) {
			dir = null;
		}
		if (!dir) {
			try {
				dir = PathUtils.tempDir;
			}
			catch (e) {
				dir = null;
			}
		}
		if (dir) {
			let promise = IOUtils.writeUTF8(
				PathUtils.join(dir, LOG_NAME),
				ZDRP.logLines.join("\n") + "\n"
			);
			if (promise && promise.catch) {
				promise.catch(function () {});
			}
		}
	}
	catch (e) {
		// Never let logging break the feature
	}
}

function logError(context, error) {
	log("ERROR " + context + ": "
		+ (error && error.message ? error.message : String(error))
		+ (error && error.stack ? "\n" + error.stack : ""));
}

function safeHref(doc) {
	try {
		return doc.location.href;
	}
	catch (e) {
		return "?";
	}
}

function closestElement(el, selector) {
	if (!el) {
		return null;
	}
	if (typeof el.closest === "function") {
		try {
			let found = el.closest(selector);
			if (found) {
				return found;
			}
		}
		catch (e) {
			// Fall back to a manual walk
		}
	}
	let node = el.parentElement;
	while (node) {
		if (typeof node.matches === "function" && node.matches(selector)) {
			return node;
		}
		node = node.parentElement;
	}
	return null;
}

function getState(reader) {
	let state = ZDRP.states.get(reader);
	if (!state) {
		state = {
			reader: reader,
			doc: null,
			pins: Object.create(null),
			drag: null,
			scanTimer: null,
			correctTimer: null,
			polling: false,
			destroyed: false,
			suppressClickUntil: 0,
			installedLogged: false,
			onPointerDown: null,
			onBarClick: null,
			onResize: null
		};
		ZDRP.states.set(reader, state);
		ZDRP.allStates.add(state);
	}
	return state;
}

function installReader(reader) {
	if (!reader) {
		return;
	}
	let state = getState(reader);
	if (state.destroyed || state.polling || state.doc) {
		return;
	}
	state.polling = true;
	let attempts = 0;
	if (!state.installedLogged) {
		state.installedLogged = true;
		log("installReader item=" + (reader.itemID || "?")
			+ " type=" + (reader.type || "?")
			+ " win=" + (() => {
				try {
					return !!reader._iframeWindow;
				}
				catch (e) {
					return false;
				}
			})());
	}

	let check = function () {
		if (state.destroyed) {
			state.polling = false;
			return;
		}
		let win = null;
		let doc = null;
		try {
			win = reader._iframeWindow;
			doc = win && win.document;
		}
		catch (e) {
			win = null;
			doc = null;
		}
		if (doc && doc.documentElement && doc.defaultView) {
			state.polling = false;
			attachDoc(reader, doc);
			return;
		}
		attempts++;
		if (attempts % 50 === 0) {
			log("waiting reader doc attempts=" + attempts
				+ " win=" + !!win
				+ " doc=" + !!doc);
		}
		if (attempts > 300) {
			state.polling = false;
			log("reader doc timeout item=" + (reader.itemID || "?"));
			return;
		}
		setTimeout(check, 200);
	};

	check();
}

function attachDoc(reader, doc) {
	let state = getState(reader);
	if (!state || state.destroyed || !doc) {
		return;
	}
	if (state.doc === doc) {
		scanPopups(reader, state);
		return;
	}
	if (state.doc) {
		cleanupDoc(state);
	}
	if (!doc.defaultView) {
		log("attachDoc: no defaultView " + safeHref(doc));
		return;
	}

	state.doc = doc;
	try {
		injectStyle(doc);
	}
	catch (e) {
		logError("injectStyle", e);
	}

	state.onPointerDown = function (event) {
		onPointerDown(reader, state, event);
	};
	state.onBarClick = function (event) {
		onBarClick(reader, state, event);
	};
	state.onResize = function () {
		reapplyPins(state);
	};

	try {
		doc.addEventListener("pointerdown", state.onPointerDown, true);
		doc.addEventListener("click", state.onBarClick, true);
		doc.defaultView.addEventListener("resize", state.onResize);
	}
	catch (e) {
		logError("addEventListener", e);
	}

	scanPopups(reader, state);
	log("attachDoc " + safeHref(doc)
		+ " popups=" + doc.querySelectorAll(".view-popup").length);

	state.scanTimer = setInterval(function () {
		try {
			if (!state.doc || !state.doc.defaultView) {
				cleanupDoc(state);
				return;
			}
			scanPopups(reader, state);
		}
		catch (e) {
			cleanupDoc(state);
		}
	}, 250);

	// Keep pinned popups fixed even when React re-renders and changes the
	// anchor transform (scrolling, zooming, sidebar resize).
	state.correctTimer = setInterval(function () {
		try {
			if (!state.doc || !state.doc.defaultView || state.drag) {
				return;
			}
			let popups = state.doc.querySelectorAll(".view-popup[" + PIN_ATTR + "]");
			for (let i = 0; i < popups.length; i++) {
				let popup = popups[i];
				let kind = popup.getAttribute(KIND_ATTR);
				let pin = kind && state.pins[kind];
				if (pin) {
					positionPopup(popup, pin.x, pin.y);
				}
			}
		}
		catch (e) {
			// ignore
		}
	}, 250);
}

function cleanupDoc(state) {
	if (!state || !state.doc) {
		return;
	}
	let doc = state.doc;
	if (state.scanTimer) {
		clearInterval(state.scanTimer);
		state.scanTimer = null;
	}
	if (state.correctTimer) {
		clearInterval(state.correctTimer);
		state.correctTimer = null;
	}
	try {
		doc.removeEventListener("pointerdown", state.onPointerDown, true);
		doc.removeEventListener("click", state.onBarClick, true);
		if (doc.defaultView) {
			doc.defaultView.removeEventListener("resize", state.onResize);
		}
		doc.documentElement.classList.remove("zdrp-dragging", "zdrp-armed");
		let style = doc.getElementById(STYLE_ID);
		if (style) {
			style.remove();
		}
		let bars = doc.querySelectorAll("." + BAR_CLASS);
		for (let i = 0; i < bars.length; i++) {
			bars[i].remove();
		}
		let popups = doc.querySelectorAll(".view-popup[" + READY_ATTR + "]");
		for (let i = 0; i < popups.length; i++) {
			popups[i].removeAttribute(READY_ATTR);
			popups[i].removeAttribute(KIND_ATTR);
			popups[i].removeAttribute(PIN_ATTR);
			popups[i].style.removeProperty("translate");
			popups[i].style.paddingTop = "";
		}
	}
	catch (e) {
		// The reader may already be gone
	}
	state.doc = null;
	endDrag(state);
}

function injectStyle(doc) {
	if (doc.getElementById(STYLE_ID)) {
		return;
	}
	let style = doc.createElement("style");
	style.id = STYLE_ID;
	style.setAttribute("type", "text/css");
	style.textContent = CSS_TEXT;
	(doc.head || doc.documentElement).appendChild(style);
}

function scanPopups(reader, state) {
	let doc = state.doc;
	if (!doc || !doc.documentElement) {
		return;
	}
	let popups = doc.querySelectorAll(".view-popup");
	for (let i = 0; i < popups.length; i++) {
		setupPopup(reader, state, popups[i]);
	}
}

function setupPopup(reader, state, popup) {
	if (!popup || !popup.isConnected || popup.hasAttribute(READY_ATTR)) {
		return;
	}
	let kind = null;
	for (let cls in KIND_BY_CLASS) {
		if (popup.classList.contains(cls)) {
			kind = KIND_BY_CLASS[cls];
			break;
		}
	}
	if (!kind) {
		return;
	}
	popup.setAttribute(READY_ATTR, "1");
	popup.setAttribute(KIND_ATTR, kind);
	popup.style.paddingTop = "18px";

	let doc = popup.ownerDocument;
	let bar = doc.createElement("div");
	bar.className = BAR_CLASS;
	bar.setAttribute("aria-hidden", "true");
	bar.title = "按住拖动可移动弹窗；双击恢复默认位置";
	bar.style.cssText = [
		"position:absolute",
		"top:0",
		"left:0",
		"right:0",
		"height:18px",
		"z-index:2147483000",
		"cursor:grab",
		"border-radius:6px 6px 0 0",
		"background:rgba(127,127,127,0.10)",
		"touch-action:none",
		"-moz-user-select:none",
		"user-select:none"
	].join(";");
	bar.addEventListener("pointerdown", function (event) {
		onPointerDown(reader, state, event);
	}, true);

	let grip = doc.createElement("div");
	grip.style.cssText = [
		"position:absolute",
		"left:50%",
		"top:50%",
		"width:36px",
		"height:3px",
		"margin-left:-18px",
		"margin-top:-1.5px",
		"border-radius:2px",
		"background:var(--fill-tertiary,#9a9a9a)",
		"opacity:0.7",
		"pointer-events:none"
	].join(";");
	bar.appendChild(grip);
	popup.appendChild(bar);

	let pin = state.pins[kind];
	if (pin) {
		applyPin(state, popup, pin);
		setTimeout(function () {
			try {
				if (popup.isConnected) {
					applyPin(state, popup, state.pins[kind] || pin);
				}
			}
			catch (e) {
				// ignore
			}
		}, 0);
	}

	log("setup popup kind=" + kind
		+ " class=" + String(popup.className)
		+ " parent=" + String(popup.parentElement && popup.parentElement.className));
}

function positionPopup(popup, x, y) {
	let parent = popup.parentElement;
	if (!parent) {
		return null;
	}
	let parentRect;
	try {
		parentRect = parent.getBoundingClientRect();
	}
	catch (e) {
		return null;
	}
	if (!parentRect || parentRect.width <= 0 || parentRect.height <= 0) {
		return null;
	}

	let width = popup.offsetWidth || 0;
	let height = popup.offsetHeight || 0;
	let maxX = Math.max(MARGIN, parentRect.width - width - MARGIN);
	let maxY = Math.max(MARGIN, parentRect.height - height - MARGIN);
	x = Math.min(Math.max(x, MARGIN), maxX);
	y = Math.min(Math.max(y, MARGIN), maxY);

	try {
		// Measure React's own position with our offset removed
		popup.style.setProperty("translate", "0px 0px", "important");
		let rect = popup.getBoundingClientRect();
		let baseX = rect.left - parentRect.left;
		let baseY = rect.top - parentRect.top;
		let tx = x - baseX;
		let ty = y - baseY;
		popup.style.setProperty(
			"translate",
			tx + "px " + ty + "px",
			"important"
		);
	}
	catch (e) {
		logError("positionPopup", e);
		return null;
	}

	return { x: x, y: y };
}

function applyPin(state, popup, pin) {
	if (!pin || !popup.isConnected) {
		return null;
	}
	let pos = positionPopup(popup, pin.x, pin.y);
	if (!pos) {
		return null;
	}
	popup.setAttribute(PIN_ATTR, "1");
	let kind = popup.getAttribute(KIND_ATTR);
	if (kind) {
		state.pins[kind] = pos;
	}
	return pos;
}

function unpinPopup(state, popup) {
	let kind = popup.getAttribute(KIND_ATTR);
	if (kind) {
		delete state.pins[kind];
	}
	popup.removeAttribute(PIN_ATTR);
	try {
		popup.style.removeProperty("translate");
	}
	catch (e) {
		// ignore
	}
}

function reapplyPins(state) {
	if (!state.doc) {
		return;
	}
	let popups = state.doc.querySelectorAll(".view-popup[" + PIN_ATTR + "]");
	for (let i = 0; i < popups.length; i++) {
		let popup = popups[i];
		let kind = popup.getAttribute(KIND_ATTR);
		let pin = kind && state.pins[kind];
		if (pin) {
			applyPin(state, popup, pin);
		}
	}
}

function onPointerDown(reader, state, event) {
	if (event.button !== 0 || event.isPrimary === false || state.drag) {
		return;
	}

	let bar = closestElement(event.target, "." + BAR_CLASS);
	let popup = bar && closestElement(bar, ".view-popup");

	// Fallback: the top 18px of a popup (its padding) also works as a handle
	if (!bar || !popup) {
		let candidate = closestElement(event.target, ".view-popup");
		if (candidate && candidate.hasAttribute(READY_ATTR)
				&& event.target === candidate) {
			let rect = candidate.getBoundingClientRect();
			if (event.clientY - rect.top <= 18) {
				popup = candidate;
				bar = candidate;
			}
		}
	}

	if (!popup || !popup.hasAttribute(READY_ATTR)) {
		return;
	}
	let parent = popup.parentElement;
	if (!parent) {
		return;
	}

	event.stopPropagation();
	try {
		bar.setPointerCapture(event.pointerId);
	}
	catch (e) {
		// ignore
	}

	let doc = popup.ownerDocument;
	doc.documentElement.classList.add("zdrp-armed");
	doc.documentElement.style.setProperty("user-select", "none", "important");
	doc.documentElement.style.setProperty("-moz-user-select", "none", "important");

	let parentRect;
	let popupRect;
	try {
		parentRect = parent.getBoundingClientRect();
		popupRect = popup.getBoundingClientRect();
	}
	catch (e) {
		logError("pointerdown rect", e);
		return;
	}

	let win = doc.defaultView;
	if (!win) {
		log("pointerdown: no defaultView");
		return;
	}

	let drag = {
		popup: popup,
		bar: bar,
		win: win,
		pointerId: event.pointerId,
		startClientX: event.clientX,
		startClientY: event.clientY,
		startX: popupRect.left - parentRect.left,
		startY: popupRect.top - parentRect.top,
		x: 0,
		y: 0,
		active: false,
		onMove: null,
		onUp: null
	};
	drag.x = drag.startX;
	drag.y = drag.startY;
	drag.onMove = function (e) {
		onDragMove(state, e);
	};
	drag.onUp = function (e) {
		onDragEnd(state, e);
	};

	state.drag = drag;
	win.addEventListener("pointermove", drag.onMove, true);
	win.addEventListener("pointerup", drag.onUp, true);
	win.addEventListener("pointercancel", drag.onUp, true);
	win.addEventListener("blur", drag.onUp, true);
	log("pointerdown on popup " + String(popup.className));
}

function onDragMove(state, event) {
	let drag = state.drag;
	if (!drag) {
		return;
	}
	if (drag.pointerId !== undefined && event.pointerId !== undefined
			&& drag.pointerId !== event.pointerId) {
		return;
	}
	if (!drag.popup.isConnected) {
		endDrag(state);
		return;
	}

	let dx = event.clientX - drag.startClientX;
	let dy = event.clientY - drag.startClientY;
	if (!drag.active) {
		if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) {
			return;
		}
		drag.active = true;
		drag.popup.setAttribute(PIN_ATTR, "1");
		drag.popup.ownerDocument.documentElement.classList.add("zdrp-dragging");
		log("drag start dx=" + dx + " dy=" + dy);
	}

	let pos = positionPopup(drag.popup, drag.startX + dx, drag.startY + dy);
	if (pos) {
		drag.x = pos.x;
		drag.y = pos.y;
	}
	if (event.cancelable) {
		event.preventDefault();
	}
	event.stopPropagation();
}

function onDragEnd(state, event) {
	let drag = state.drag;
	if (!drag) {
		return;
	}
	if (event && event.type === "pointerup"
			&& drag.pointerId !== event.pointerId) {
		return;
	}

	let doc = drag.popup.ownerDocument;
	let active = drag.active;
	try {
		drag.bar.releasePointerCapture(drag.pointerId);
	}
	catch (e) {
		// ignore
	}
	try {
		drag.win.removeEventListener("pointermove", drag.onMove, true);
		drag.win.removeEventListener("pointerup", drag.onUp, true);
		drag.win.removeEventListener("pointercancel", drag.onUp, true);
		drag.win.removeEventListener("blur", drag.onUp, true);
		doc.documentElement.classList.remove("zdrp-dragging", "zdrp-armed");
		doc.documentElement.style.removeProperty("user-select");
		doc.documentElement.style.removeProperty("-moz-user-select");
	}
	catch (e) {
		// ignore
	}

	if (active) {
		let kind = drag.popup.getAttribute(KIND_ATTR);
		if (kind) {
			state.pins[kind] = { x: drag.x, y: drag.y };
		}
		state.suppressClickUntil = Date.now() + 500;
		log("drag end x=" + drag.x + " y=" + drag.y + " kind=" + kind);
		if (event && event.type !== "blur" && event.cancelable) {
			event.preventDefault();
		}
		if (event && event.type !== "blur") {
			event.stopPropagation();
		}
	}

	state.drag = null;
}

function onBarClick(reader, state, event) {
	if (Date.now() < state.suppressClickUntil) {
		return;
	}
	if (event.detail !== 2) {
		return;
	}
	let bar = closestElement(event.target, "." + BAR_CLASS);
	if (!bar) {
		return;
	}
	let popup = closestElement(bar, ".view-popup");
	if (!popup || state.drag) {
		return;
	}
	unpinPopup(state, popup);
	log("unpin " + String(popup.className));
	event.stopPropagation();
	event.preventDefault();
}

function endDrag(state) {
	let drag = state.drag;
	if (!drag) {
		return;
	}
	try {
		drag.bar.releasePointerCapture(drag.pointerId);
	}
	catch (e) {
		// ignore
	}
	try {
		drag.win.removeEventListener("pointermove", drag.onMove, true);
		drag.win.removeEventListener("pointerup", drag.onUp, true);
		drag.win.removeEventListener("pointercancel", drag.onUp, true);
		drag.win.removeEventListener("blur", drag.onUp, true);
		if (drag.popup.ownerDocument) {
			drag.popup.ownerDocument.documentElement.classList.remove(
				"zdrp-dragging", "zdrp-armed"
			);
			drag.popup.ownerDocument.documentElement.style.removeProperty("user-select");
			drag.popup.ownerDocument.documentElement.style.removeProperty("-moz-user-select");
		}
	}
	catch (e) {
		// ignore
	}
	state.drag = null;
}

function registerReaderEvent(type, handler) {
	try {
		Zotero.Reader.registerEventListener(type, handler, ZDRP.id);
		return true;
	}
	catch (e) {
		logError("register " + type, e);
		return false;
	}
}

async function startup({ id, version, rootURI }, reason) {
	log("startup begin");
	try {
		await Zotero.initializationPromise;
	}
	catch (e) {
		logError("initializationPromise", e);
	}
	try {
		if (Zotero.uiReadyPromise) {
			await Zotero.uiReadyPromise;
		}
	}
	catch (e) {
		logError("uiReadyPromise", e);
	}

	if (id) {
		ZDRP.id = id;
	}
	log("startup version=" + version
		+ " zotero=" + (() => {
			try {
				return Zotero.version;
			}
			catch (e) {
				return "?";
			}
		})()
		+ " reader=" + !!Zotero.Reader);

	let attempts = 0;
	let register = function () {
		if (!Zotero.Reader || !Zotero.Reader.registerEventListener) {
			attempts++;
			if (attempts < 200) {
				setTimeout(register, 200);
			}
			else {
				log("Zotero.Reader unavailable");
			}
			return;
		}

		ZDRP.toolbarHandler = function (event) {
			try {
				installReader(event.reader);
			}
			catch (e) {
				logError("renderToolbar", e);
			}
		};
		registerReaderEvent("renderToolbar", ZDRP.toolbarHandler);

		ZDRP.selectionHandler = function (event) {
			try {
				let reader = event.reader;
				let doc = event.doc;
				log("selection event reader=" + !!reader + " doc=" + !!doc);
				if (!reader || !doc) {
					return;
				}
				installReader(reader);
				attachDoc(reader, doc);
				let popup = doc.querySelector(".view-popup.selection-popup");
				log("selection popup=" + !!popup
					+ (popup ? " class=" + String(popup.className) : ""));
				if (popup) {
					let state = getState(reader);
					setupPopup(reader, state, popup);
					let kind = popup.getAttribute(KIND_ATTR);
					let pin = kind && state.pins[kind];
					if (pin && !state.drag) {
						applyPin(state, popup, pin);
					}
				}
			}
			catch (e) {
				logError("renderTextSelectionPopup", e);
			}
		};
		registerReaderEvent("renderTextSelectionPopup", ZDRP.selectionHandler);

		try {
			for (let reader of (Zotero.Reader._readers || [])) {
				installReader(reader);
			}
		}
		catch (e) {
			logError("initial readers", e);
		}

		ZDRP.readerScanTimer = setInterval(function () {
			try {
				for (let reader of (Zotero.Reader._readers || [])) {
					installReader(reader);
				}
			}
			catch (e) {
				// ignore
			}
		}, 1000);

		log("registered listeners");
	};

	register();
}

function shutdown({ id, version, rootURI }, reason) {
	if (reason === APP_SHUTDOWN) {
		return;
	}
	if (ZDRP.readerScanTimer) {
		clearInterval(ZDRP.readerScanTimer);
		ZDRP.readerScanTimer = null;
	}
	try {
		if (ZDRP.toolbarHandler) {
			Zotero.Reader.unregisterEventListener(
				"renderToolbar", ZDRP.toolbarHandler
			);
		}
		if (ZDRP.selectionHandler) {
			Zotero.Reader.unregisterEventListener(
				"renderTextSelectionPopup", ZDRP.selectionHandler
			);
		}
	}
	catch (e) {
		// ignore
	}
	for (let state of Array.from(ZDRP.allStates)) {
		state.destroyed = true;
		cleanupDoc(state);
	}
	ZDRP.allStates.clear();
	log("shutdown");
}

function install(data, reason) {}
function uninstall(data, reason) {}
