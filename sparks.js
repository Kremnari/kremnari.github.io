/* sparks.js — revised
 * Same idea and same public surface (startAnims, window.colors, window.pause),
 * with mobile layout fixes, one render loop, time-based motion, and a few
 * optional visual upgrades in window.sparksOpts.
 */
(function () {
	'use strict';

	var ONE_LINE  = ['D i g i t a l   P s y c h e G e n e s i s'];
	var TWO_LINES = ['D i g i t a l', 'P s y c h e G e n e s i s'];
	var FONT = 'Asiach';
	var MAX_FONT_PX = 112;     // the old 7em cap
	var MIN_ONE_LINE_PX = 52;  // below this, wrap onto two lines instead

	window.pause = false;
	window.colors = {
		base: '#2c4c4a',                           // matches body bg (was 44,76,66 -> visible box)
		exp: ['rgba(50, 205, 50, 1)', 'rgba(50, 205, 50, 0.25)'],
		parts: ['rgba(2, 202, 52, 0.75)', 'rgba(4, 139, 37, 1)'],
		dpg: 'rgba(4, 5, 4)',
		stroke: [[0, 100, 0], [127, 255, 255]]
	};
	window.sparksOpts = {
		persistence: true,   // letters hold a fading charge after impacts
		trails: false,        // short streaks behind each spark
		arc: 0.15,           // 0 = straight shots, higher = more curve
		chargeFade: 0.02     // per-60fps-frame decay of the charge layer
	};

	var canvas, ctx, chargeCv, chargeCtx, textCv;
	var W = 0, H = 0, dpr = 1;
	var layout = null;              // {lines, fontPx, lineH, cx, cy, targets}
	var particles = [], explosions = [];
	var spriteP = null, spriteE = null, spriteKey = '';
	var strokeAt = 0, strokeInc = 2;
	var visible = true, last = 0, started = false;
	var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

	// ---------- layout ----------

	function fontStr(px) { return px + 'px ' + FONT; }

	function fitLines(lines, maxW) {
		ctx.font = fontStr(100);
		var widest = 0;
		for (var i = 0; i < lines.length; i++) widest = Math.max(widest, ctx.measureText(lines[i]).width);
		return Math.min(MAX_FONT_PX, Math.floor(100 * maxW / widest));
	}

	function relayout() {
		var parent = canvas.parentNode;
		var newW = Math.floor(parent.clientWidth);
		if (!newW) return;
		dpr = Math.min(window.devicePixelRatio || 1, 2.5); // cap fill cost on 3x phones
		W = newW;

		var maxW = W - 16;
		var lines = ONE_LINE, px = fitLines(ONE_LINE, maxW);
		if (px < MIN_ONE_LINE_PX) {
			var px2 = fitLines(TWO_LINES, maxW);
			if (px2 > px) { lines = TWO_LINES; px = px2; }
		}
		var lineH = px * 1.05;
		H = Math.round(lines.length * lineH + Math.max(60, px * 0.9));

		// backing store in device px, display size in CSS px (the missing piece on mobile)
		canvas.width = Math.round(W * dpr);
		canvas.height = Math.round(H * dpr);
		canvas.style.width = W + 'px';
		canvas.style.height = H + 'px';
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

		chargeCv.width = canvas.width;
		chargeCv.height = canvas.height;
		chargeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

		layout = { lines: lines, fontPx: px, lineH: lineH, cx: W / 2, cy: H / 2 };
		layout.targets = sampleGlyphs();
		buildTextLayer();

		var count = Math.max(16, Math.min(50, Math.round(W / 16)));
		particles = [];
		for (var i = 0; i < count; i++) particles.push(new Particle(i % 2 === 1, true));
		explosions = [];
		spriteKey = '';
	}

	function drawLines(c, method) {
		c.font = fontStr(layout.fontPx);
		c.textAlign = 'center';
		c.textBaseline = 'middle';
		var n = layout.lines.length;
		for (var i = 0; i < n; i++) {
			c[method](layout.lines[i], layout.cx, layout.cy + (i - (n - 1) / 2) * layout.lineH);
		}
	}

	// Sample pixels that are actually inside letters, so every spark lands on ink.
	function sampleGlyphs() {
		var m = document.createElement('canvas');
		m.width = W; m.height = H;
		var mc = m.getContext('2d');
		mc.fillStyle = '#fff';
		drawLines(mc, 'fillText');
		var data = mc.getImageData(0, 0, W, H).data, pts = [];
		var step = layout.fontPx > 60 ? 3 : 2;
		for (var y = 0; y < H; y += step)
			for (var x = 0; x < W; x += step)
				if (data[(y * W + x) * 4 + 3] > 200) pts.push(x, y);
		return new Float32Array(pts);
	}

	// Text is static, so render it once. It must be ONE composite op: a second
	// fillText under destination-atop would erase everything outside its own glyphs.
	function buildTextLayer() {
		textCv = textCv || document.createElement('canvas');
		textCv.width = canvas.width; textCv.height = canvas.height;
		var t = textCv.getContext('2d');
		t.setTransform(dpr, 0, 0, dpr, 0, 0);
		t.fillStyle = window.colors.dpg;
		drawLines(t, 'fillText');
	}

	// ---------- sprites (gradients built once, not per object per frame) ----------

	function buildSprites() {
		var c = window.colors, key = c.parts.join() + c.exp.join();
		if (key === spriteKey) return;
		spriteKey = key;

		var r = 3, s = Math.ceil(r * 2 * dpr);
		spriteP = document.createElement('canvas'); spriteP.width = spriteP.height = s;
		var p = spriteP.getContext('2d'); p.scale(dpr, dpr);
		var g = p.createRadialGradient(r, r, r - 2, r, r, r);
		g.addColorStop(0, c.parts[0]); g.addColorStop(1, c.parts[1]);
		p.fillStyle = g; p.beginPath(); p.arc(r, r, r, 0, Math.PI * 2); p.fill();

		var R = 32, S = Math.ceil(R * 2 * dpr);
		spriteE = document.createElement('canvas'); spriteE.width = spriteE.height = S;
		var e = spriteE.getContext('2d'); e.scale(dpr, dpr);
		g = e.createRadialGradient(R, R, 0, R, R, R);
		g.addColorStop(0, c.exp[0]); g.addColorStop(0.25, c.exp[0]); g.addColorStop(1, c.exp[1]);
		e.fillStyle = g; e.beginPath(); e.arc(R, R, R * 0.88, 0, Math.PI * 2); e.fill();
	}

	// ---------- actors ----------

	function Particle(fromLeft, stagger) {
		this.left = fromLeft;
		this.reset(stagger);
	}
	Particle.prototype.reset = function (stagger) {
		var t = layout.targets, i = (Math.random() * (t.length / 2) | 0) * 2;
		this.sx = this.left ? 10 : W - 10;
		this.sy = H / 2;
		this.tx = t.length ? t[i] : W / 2;
		this.ty = t.length ? t[i + 1] : H / 2;
		// a control point bowed off the straight line gives each spark a slight arc
		var mx = (this.sx + this.tx) / 2, my = (this.sy + this.ty) / 2;
		var bow = (Math.random() - 0.5) * 2 * window.sparksOpts.arc * Math.abs(this.tx - this.sx);
		this.cx = mx; this.cy = my + bow;
		var speed = Math.max(2.5, Math.min(5, W / 160)); // px per 60fps frame
		this.dur = Math.max(8, Math.abs(this.tx - this.sx) / speed);
		this.t = stagger ? Math.random() * this.dur : 0;
		this.x = this.px = undefined;
		this.place();
	};
	Particle.prototype.place = function () {
		var u = this.t / this.dur, a = 1 - u;
		this.px = this.x; this.py = this.y; // undefined right after reset -> no trail

		this.x = a * a * this.sx + 2 * a * u * this.cx + u * u * this.tx;
		this.y = a * a * this.sy + 2 * a * u * this.cy + u * u * this.ty;
	};
	Particle.prototype.update = function (dt) {
		this.t += dt;
		if (this.t >= this.dur) {
			explosions.push({ x: this.tx, y: this.ty, f: 0 });
			this.reset(false);
		} else this.place();
	};

	// ---------- render ----------

	function frame(now) {
		requestAnimationFrame(frame);
		var dt = last ? Math.min((now - last) / 16.667, 3) : 1; // 60fps-frame units
		last = now;
		if (window.pause || !visible || !layout) return;
		buildSprites();
		var o = window.sparksOpts;

		for (var i = 0; i < particles.length; i++) particles[i].update(dt);

		// charge layer: decays a little each frame, impacts add to it
		if (o.persistence) {
			chargeCtx.globalCompositeOperation = 'destination-out';
			chargeCtx.fillStyle = 'rgba(0,0,0,' + Math.min(1, o.chargeFade * dt) + ')';
			chargeCtx.fillRect(0, 0, W, H);
			chargeCtx.globalCompositeOperation = 'lighter';
		}

		ctx.clearRect(0, 0, W, H);
		if (o.persistence) ctx.drawImage(chargeCv, 0, 0, W, H);

		ctx.globalCompositeOperation = 'lighter';
		explosions = explosions.filter(function (e) {
			e.f += 0.25 * dt;
			if (e.f > 15) return false;
			var r = e.f + 2;
			ctx.drawImage(spriteE, e.x - r, e.y - r, r * 2, r * 2);
			if (o.persistence) {
				chargeCtx.globalAlpha = 0.06 * dt;
				chargeCtx.drawImage(spriteE, e.x - r, e.y - r, r * 2, r * 2);
				chargeCtx.globalAlpha = 1;
			}
			return true;
		});

		// the original trick: keep light only where the letters are
		ctx.globalCompositeOperation = 'destination-atop';
		ctx.drawImage(textCv, 0, 0, W, H);
		ctx.globalCompositeOperation = 'destination-over';
		ctx.fillStyle = window.colors.base;
		ctx.fillRect(0, 0, W, H);
		ctx.globalCompositeOperation = 'source-over';

		var col = colourGradientor(strokeAt / 100, window.colors.stroke[0], window.colors.stroke[1]);
		ctx.strokeStyle = 'rgb(' + col.join(',') + ')';
		ctx.lineWidth = layout.fontPx > 60 ? 0.5 : 0.75;
		drawLines(ctx, 'strokeText');
		strokeAt += strokeInc * dt;
		if (strokeAt > 100) { strokeAt = 100; strokeInc = -Math.abs(strokeInc); }
		if (strokeAt < 0)   { strokeAt = 0;   strokeInc =  Math.abs(strokeInc); }

		if (o.trails) {
			ctx.globalCompositeOperation = 'lighter';
			ctx.strokeStyle = 'rgba(2, 202, 52, 0.35)';
			ctx.lineWidth = 2;
			ctx.lineCap = 'round';
			ctx.beginPath();
			for (i = 0; i < particles.length; i++) {
				var p = particles[i];
				if (p.px === undefined) continue;
				ctx.moveTo(p.x, p.y);
				ctx.lineTo(p.x + (p.px - p.x) * 3, p.y + (p.py - p.y) * 3);
			}
			ctx.stroke();
			ctx.globalCompositeOperation = 'source-over';
		}
		for (i = 0; i < particles.length; i++) {
			ctx.drawImage(spriteP, particles[i].x - 3, particles[i].y - 3, 6, 6);
		}
	}

	function drawStatic() {
		ctx.clearRect(0, 0, W, H);
		ctx.fillStyle = window.colors.base; ctx.fillRect(0, 0, W, H);
		ctx.fillStyle = window.colors.dpg; drawLines(ctx, 'fillText');
		ctx.strokeStyle = 'rgb(' + window.colors.stroke[1].join(',') + ')';
		ctx.lineWidth = 0.75; drawLines(ctx, 'strokeText');
	}

	// ---------- boot ----------

	window.startAnims = function () {
		if (started) return;
		started = true;
		canvas = document.getElementById('slayer1');
		canvas.style.display = 'block';
		canvas.style.margin = '0 auto';
		ctx = canvas.getContext('2d');
		chargeCv = document.createElement('canvas');
		chargeCtx = chargeCv.getContext('2d');

		// The font is only used in canvas, so the browser won't fetch it on its own;
		// measuring before it arrives sizes the text for the fallback font.
		var ready = document.fonts && document.fonts.load
			? document.fonts.load(fontStr(40), 'Dg').catch(function () {})
			: Promise.resolve();

		ready.then(function () {
			relayout();
			if (reduceMotion) { drawStatic(); }
			else requestAnimationFrame(frame);

			// Only width matters: mobile URL-bar show/hide changes height constantly.
			var pending = false, lastW = W;
			var onResize = function () {
				if (pending) return;
				pending = true;
				requestAnimationFrame(function () {
					pending = false;
					if (Math.floor(canvas.parentNode.clientWidth) === lastW) return;
					relayout(); lastW = W;
					if (reduceMotion) drawStatic();
				});
			};
			if (window.ResizeObserver) new ResizeObserver(onResize).observe(canvas.parentNode);
			else window.addEventListener('resize', onResize);

			if (window.IntersectionObserver) {
				new IntersectionObserver(function (es) { visible = es[0].isIntersecting; last = 0; })
					.observe(canvas);
			}
		});
	};

	window.colourGradientor = function (p, a, b) {
		return [0, 1, 2].map(function (k) { return Math.round(a[k] * p + b[k] * (1 - p)); });
	};
})();
