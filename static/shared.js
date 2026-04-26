// ── 共用背景 + MagicBento + GooeyNav ──
// 每个页面传入当前激活的导航索引: window.ACTIVE_NAV_IDX

(async function () {
    // OGL 背景
    try {
        const { Renderer, Program, Mesh, Triangle } =
            await import('https://cdn.jsdelivr.net/npm/ogl@0.0.32/+esm');
        const container = document.getElementById('shader-canvas');
        const renderer = new Renderer();
        const gl = renderer.gl;
        container.appendChild(gl.canvas);
        const program = new Program(gl, {
            vertex: `attribute vec2 uv,position;varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position,0,1);}`,
            fragment: `precision highp float;uniform float iTime;uniform vec3 iResolution;varying vec2 vUv;void main(){vec2 uv=vUv*2.-1.;uv.x*=iResolution.x/iResolution.y;float d=length(uv);vec3 col=mix(vec3(.02,.05,.15),vec3(.1,.1,.3),sin(d*3.-iTime)*.5+.5);gl_FragColor=vec4(col,1.);}`,
            uniforms: { iTime: { value: 0 }, iResolution: { value: [0, 0, 0] } }
        });
        const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });
        window._shaderR = { renderer, program, mesh };
    } catch (e) { console.warn('OGL 失败', e); }

    // 粒子背景
    const pCanvas = document.getElementById('particles-canvas');
    const ctx = pCanvas.getContext('2d');
    let particles = [];
    const mouse = { x: -1000, y: -1000 };
    const pCfg = { count: 200, speed: .15, baseSize: 1.2, interactionRadius: 120 };

    class Particle {
        constructor() { this.init(); }
        init() {
            this.x = Math.random() * innerWidth; this.y = Math.random() * innerHeight;
            this.vx = (Math.random() - .5) * pCfg.speed; this.vy = (Math.random() - .5) * pCfg.speed;
            this.size = Math.random() * pCfg.baseSize + .5;
        }
        update() {
            this.x += this.vx; this.y += this.vy;
            const dx = mouse.x - this.x, dy = mouse.y - this.y, d = Math.sqrt(dx * dx + dy * dy);
            if (d < pCfg.interactionRadius) { const f = (pCfg.interactionRadius - d) / pCfg.interactionRadius; this.x -= dx * f * .03; this.y -= dy * f * .03; }
            if (this.x < 0 || this.x > innerWidth) this.vx *= -1;
            if (this.y < 0 || this.y > innerHeight) this.vy *= -1;
        }
        draw() { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2); ctx.fill(); }
    }

    function initBg() {
        if (window._shaderR) {
            window._shaderR.renderer.setSize(innerWidth, innerHeight);
            const { gl, program } = window._shaderR;
            pCanvas.width = innerWidth; pCanvas.height = innerHeight;
            program.uniforms.iResolution.value = [gl.canvas.width, gl.canvas.height, 0];
        } else { pCanvas.width = innerWidth; pCanvas.height = innerHeight; }
        particles = [];
        for (let i = 0; i < pCfg.count; i++) particles.push(new Particle());
        for (let i = 0; i < 12; i++) {
            const s = document.createElement('div'); s.className = 'star';
            const w = (Math.random() * 3 + 1) + 'px';
            s.style.cssText = `left:${Math.random() * 100}%;top:${Math.random() * 100}%;width:${w};height:${w};animation-delay:${Math.random() * 3}s;`;
            document.body.appendChild(s);
        }
        document.addEventListener('mousemove', e => {
            const sp = document.getElementById('spotlight');
            if (sp) { sp.style.left = e.clientX + 'px'; sp.style.top = e.clientY + 'px'; }
        });
        document.addEventListener('click', e => {
            const ef = document.createElement('div'); ef.className = 'click-effect';
            ef.style.left = e.clientX + 'px'; ef.style.top = e.clientY + 'px';
            document.body.appendChild(ef); setTimeout(() => ef.remove(), 1000);
        });
    }
    window.addEventListener('resize', initBg);
    window.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });

    function loop(t) {
        requestAnimationFrame(loop);
        if (window._shaderR) { window._shaderR.program.uniforms.iTime.value = t * .001; window._shaderR.renderer.render({ scene: window._shaderR.mesh }); }
        ctx.clearRect(0, 0, pCanvas.width, pCanvas.height);
        particles.forEach(p => { p.update(); p.draw(); });
    }
    initBg(); loop(0);

    // MagicBento
    document.querySelectorAll('.magic-bento').forEach(card => {
        const sl = document.createElement('div'); sl.className = 'bento-spotlight'; card.appendChild(sl);
        for (let i = 0; i < 12; i++) {
            const s = document.createElement('div'); s.className = 'bento-star';
            const sz = (Math.random() * 2.5 + 1).toFixed(1);
            s.style.cssText = `width:${sz}px;height:${sz}px;left:${Math.random() * 95}%;top:${Math.random() * 95}%;--dur:${(2 + Math.random() * 3).toFixed(1)}s;--delay:-${(Math.random() * 3).toFixed(1)}s;`;
            card.appendChild(s);
        }
        card.addEventListener('mousemove', e => {
            const r = card.getBoundingClientRect();
            card.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
            card.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
        });
        card.addEventListener('click', e => {
            const r = card.getBoundingClientRect();
            const rp = document.createElement('div'); rp.className = 'bento-ripple';
            rp.style.cssText = `width:40px;height:40px;left:${e.clientX - r.left - 20}px;top:${e.clientY - r.top - 20}px;`;
            card.appendChild(rp); setTimeout(() => rp.remove(), 700);
        });
    });

    // GooeyNav
    const COLORS = ['#8400ff', '#a855f7', '#c084fc', '#8400ff', '#a855f7', '#c084fc', '#8400ff', '#7c3aed'];
    const navEl = document.getElementById('gooey-nav');
    const indicator = document.getElementById('gooey-indicator');
    const particlesEl = document.getElementById('gooey-particles');
    const navItems = Array.from(navEl.querySelectorAll('.gooey-nav-item'));
    const PAGES = ['/', '/chat', '/community', '/company', '/detect'];
    const activeIdx = window.ACTIVE_NAV_IDX || 0;

    function moveIndicator(idx) {
        const item = navItems[idx];
        const navRect = navEl.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();
        indicator.style.left = (itemRect.left - navRect.left) + 'px';
        indicator.style.width = itemRect.width + 'px';
    }

    function spawnParticles(idx) {
        const item = navItems[idx];
        const navRect = navEl.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();
        const cx = itemRect.left - navRect.left + itemRect.width / 2;
        const cy = itemRect.top - navRect.top + itemRect.height / 2;
        for (let i = 0; i < 15; i++) {
            const p = document.createElement('div'); p.className = 'gooey-particle';
            const size = 4 + Math.random() * 8;
            const angle = Math.random() * Math.PI * 2;
            const dist = 30 + Math.random() * 60;
            const tx = Math.cos(angle) * dist, ty = Math.sin(angle) * dist - 20;
            const dur = .5 + Math.random() * .6, delay = Math.random() * .2;
            const color = COLORS[Math.floor(Math.random() * COLORS.length)];
            p.style.cssText = `width:${size}px;height:${size}px;left:${cx - size / 2}px;top:${cy - size / 2}px;background:${color};--tx:${tx}px;--ty:${ty}px;--dur:${dur}s;animation-delay:${delay}s;`;
            particlesEl.appendChild(p);
            setTimeout(() => p.remove(), (dur + delay) * 1000 + 100);
        }
    }

    navItems.forEach((item, i) => {
        item.addEventListener('click', e => {
            if (i === activeIdx) return;
            e.preventDefault();
            spawnParticles(i);
            moveIndicator(i);
            // 短暂延迟后跳转，让粒子动画可见
            setTimeout(() => { window.location.href = PAGES[i]; }, 300);
        });
    });

    requestAnimationFrame(() => moveIndicator(activeIdx));
    window.addEventListener('resize', () => moveIndicator(activeIdx));
})();
