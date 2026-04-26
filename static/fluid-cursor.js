(function () {
  var canvas = document.getElementById('fluid');
  if (!canvas) return;

  var config = {
    SIM_RESOLUTION: 128,
    DYE_RESOLUTION: 1440,
    DENSITY_DISSIPATION: 4,
    VELOCITY_DISSIPATION: 2,
    PRESSURE: 0.1,
    PRESSURE_ITERATIONS: 20,
    CURL: 3,
    SPLAT_RADIUS: 0.08,
    SPLAT_FORCE: 2500,
    SHADING: true,
    COLOR_UPDATE_SPEED: 10,
    TRANSPARENT: true,
    RAINBOW_MODE: false,
    COLOR: '#2663a3'
  };

  // ── WebGL context ──────────────────────────────────────────────
  var params = { alpha: true, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false };
  var gl = canvas.getContext('webgl2', params);
  var isWebGL2 = !!gl;
  if (!isWebGL2) gl = canvas.getContext('webgl', params) || canvas.getContext('experimental-webgl', params);
  if (!gl) { console.warn('WebGL not supported'); return; }

  var halfFloat, supportLinearFiltering;
  if (isWebGL2) {
    gl.getExtension('EXT_color_buffer_float');
    supportLinearFiltering = gl.getExtension('OES_texture_float_linear');
  } else {
    halfFloat = gl.getExtension('OES_texture_half_float');
    supportLinearFiltering = gl.getExtension('OES_texture_half_float_linear');
  }

  if (!supportLinearFiltering) {
    config.DYE_RESOLUTION = 256;
    config.SHADING = false;
  }

  gl.clearColor(0, 0, 0, 1);

  var halfFloatTexType = isWebGL2 ? gl.HALF_FLOAT : (halfFloat ? halfFloat.HALF_FLOAT_OES : gl.UNSIGNED_BYTE);

  // Always fall back to RGBA/UNSIGNED_BYTE if float textures aren't renderable
  function getSupportedFormat(internalFormat, format, type) {
    if (supportRenderTextureFormat(internalFormat, format, type))
      return { internalFormat: internalFormat, format: format, type: type };
    // safe fallback
    return { internalFormat: gl.RGBA, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
  }

  function supportRenderTextureFormat(internalFormat, format, type) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null);
    var fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    var status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return status === gl.FRAMEBUFFER_COMPLETE;
  }

  var fmtRGBA, fmtRG, fmtR;
  if (isWebGL2) {
    fmtRGBA = getSupportedFormat(gl.RGBA16F, gl.RGBA, halfFloatTexType);
    fmtRG   = getSupportedFormat(gl.RG16F,   gl.RG,   halfFloatTexType);
    fmtR    = getSupportedFormat(gl.R16F,    gl.RED,  halfFloatTexType);
  } else {
    fmtRGBA = getSupportedFormat(gl.RGBA, gl.RGBA, halfFloatTexType);
    fmtRG   = getSupportedFormat(gl.RGBA, gl.RGBA, halfFloatTexType);
    fmtR    = getSupportedFormat(gl.RGBA, gl.RGBA, halfFloatTexType);
  }

  // ── Helpers ────────────────────────────────────────────────────
  function hashCode(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) { h = (h << 5) - h + s.charCodeAt(i); h |= 0; }
    return h;
  }
  function addKeywords(src, kw) {
    if (!kw || !kw.length) return src;
    return kw.map(function(k){ return '#define ' + k; }).join('\n') + '\n' + src;
  }
  function compileShader(type, src, kw) {
    var s = gl.createShader(type);
    gl.shaderSource(s, addKeywords(src, kw));
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    return s;
  }
  function createProgram(vs, fs) {
    var p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(p));
    return p;
  }
  function getUniforms(prog) {
    var u = {}, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) {
      var name = gl.getActiveUniform(prog, i).name;
      u[name] = gl.getUniformLocation(prog, name);
    }
    return u;
  }
  function scaleByPixelRatio(v) { return Math.floor(v * (window.devicePixelRatio || 1)); }
  function wrap(v, lo, hi) { var r = hi - lo; return r === 0 ? lo : ((v - lo) % r) + lo; }
  function getResolution(res) {
    var ar = gl.drawingBufferWidth / gl.drawingBufferHeight;
    if (ar < 1) ar = 1 / ar;
    var mn = Math.round(res), mx = Math.round(res * ar);
    return gl.drawingBufferWidth > gl.drawingBufferHeight ? { width: mx, height: mn } : { width: mn, height: mx };
  }

  // ── Material / Program classes ─────────────────────────────────
  function Material(vs, fsSrc) {
    this.vs = vs; this.fsSrc = fsSrc; this.programs = {}; this.active = null; this.uniforms = {};
  }
  Material.prototype.setKeywords = function(kw) {
    var hash = kw.reduce(function(h, k){ return h + hashCode(k); }, 0);
    if (!this.programs[hash]) {
      var fs = compileShader(gl.FRAGMENT_SHADER, this.fsSrc, kw);
      this.programs[hash] = createProgram(this.vs, fs);
    }
    if (this.programs[hash] === this.active) return;
    this.active = this.programs[hash];
    this.uniforms = getUniforms(this.active);
  };
  Material.prototype.bind = function() { gl.useProgram(this.active); };

  function Prog(vs, fs) {
    this.program = createProgram(vs, fs);
    this.uniforms = getUniforms(this.program);
  }
  Prog.prototype.bind = function() { gl.useProgram(this.program); };

  // ── Shaders ────────────────────────────────────────────────────
  var baseVS = compileShader(gl.VERTEX_SHADER,
    'precision highp float;\n' +
    'attribute vec2 aPosition;\n' +
    'varying vec2 vUv,vL,vR,vT,vB;\n' +
    'uniform vec2 texelSize;\n' +
    'void main(){\n' +
    '  vUv=aPosition*.5+.5;\n' +
    '  vL=vUv-vec2(texelSize.x,0);\n' +
    '  vR=vUv+vec2(texelSize.x,0);\n' +
    '  vT=vUv+vec2(0,texelSize.y);\n' +
    '  vB=vUv-vec2(0,texelSize.y);\n' +
    '  gl_Position=vec4(aPosition,0,1);\n' +
    '}');

  var copyFS   = compileShader(gl.FRAGMENT_SHADER, 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv;uniform sampler2D uTexture;void main(){gl_FragColor=texture2D(uTexture,vUv);}');
  var clearFS  = compileShader(gl.FRAGMENT_SHADER, 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv;uniform sampler2D uTexture;uniform float value;void main(){gl_FragColor=value*texture2D(uTexture,vUv);}');
  var splatFS  = compileShader(gl.FRAGMENT_SHADER, 'precision highp float;precision highp sampler2D;varying vec2 vUv;uniform sampler2D uTarget;uniform float aspectRatio;uniform vec3 color;uniform vec2 point;uniform float radius;void main(){vec2 p=vUv-point;p.x*=aspectRatio;vec3 splat=exp(-dot(p,p)/radius)*color;gl_FragColor=vec4(texture2D(uTarget,vUv).xyz+splat,1);}');
  var divFS    = compileShader(gl.FRAGMENT_SHADER, 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).x,R=texture2D(uVelocity,vR).x,T=texture2D(uVelocity,vT).y,B=texture2D(uVelocity,vB).y;vec2 C=texture2D(uVelocity,vUv).xy;if(vL.x<0.)L=-C.x;if(vR.x>1.)R=-C.x;if(vT.y>1.)T=-C.y;if(vB.y<0.)B=-C.y;gl_FragColor=vec4(.5*(R-L+T-B),0,0,1);}');
  var curlFS   = compileShader(gl.FRAGMENT_SHADER, 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uVelocity;void main(){float L=texture2D(uVelocity,vL).y,R=texture2D(uVelocity,vR).y,T=texture2D(uVelocity,vT).x,B=texture2D(uVelocity,vB).x;gl_FragColor=vec4(.5*(R-L-T+B),0,0,1);}');
  var vortFS   = compileShader(gl.FRAGMENT_SHADER, 'precision highp float;precision highp sampler2D;varying vec2 vUv,vL,vR,vT,vB;uniform sampler2D uVelocity,uCurl;uniform float curl,dt;void main(){float L=texture2D(uCurl,vL).x,R=texture2D(uCurl,vR).x,T=texture2D(uCurl,vT).x,B=texture2D(uCurl,vB).x,C=texture2D(uCurl,vUv).x;vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L));f/=length(f)+.0001;f*=curl*C;f.y*=-1.;vec2 v=texture2D(uVelocity,vUv).xy+f*dt;gl_FragColor=vec4(clamp(v,-1000.,1000.),0,1);}');
  var pressFS  = compileShader(gl.FRAGMENT_SHADER, 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uPressure,uDivergence;void main(){float L=texture2D(uPressure,vL).x,R=texture2D(uPressure,vR).x,T=texture2D(uPressure,vT).x,B=texture2D(uPressure,vB).x,d=texture2D(uDivergence,vUv).x;gl_FragColor=vec4((L+R+B+T-d)*.25,0,0,1);}');
  var gradFS   = compileShader(gl.FRAGMENT_SHADER, 'precision mediump float;precision mediump sampler2D;varying highp vec2 vUv,vL,vR,vT,vB;uniform sampler2D uPressure,uVelocity;void main(){float L=texture2D(uPressure,vL).x,R=texture2D(uPressure,vR).x,T=texture2D(uPressure,vT).x,B=texture2D(uPressure,vB).x;vec2 v=texture2D(uVelocity,vUv).xy-vec2(R-L,T-B);gl_FragColor=vec4(v,0,1);}');
  var advFS    = compileShader(gl.FRAGMENT_SHADER,
    'precision highp float;precision highp sampler2D;\n' +
    'varying vec2 vUv;uniform sampler2D uVelocity,uSource;\n' +
    'uniform vec2 texelSize,dyeTexelSize;uniform float dt,dissipation;\n' +
    'vec4 bilerp(sampler2D s,vec2 uv,vec2 ts){\n' +
    '  vec2 st=uv/ts-.5,iuv=floor(st),fuv=fract(st);\n' +
    '  vec4 a=texture2D(s,(iuv+vec2(.5,.5))*ts),b=texture2D(s,(iuv+vec2(1.5,.5))*ts);\n' +
    '  vec4 c=texture2D(s,(iuv+vec2(.5,1.5))*ts),d=texture2D(s,(iuv+vec2(1.5,1.5))*ts);\n' +
    '  return mix(mix(a,b,fuv.x),mix(c,d,fuv.x),fuv.y);\n' +
    '}\n' +
    'void main(){\n' +
    '  #ifdef MANUAL_FILTERING\n' +
    '  vec2 coord=vUv-dt*bilerp(uVelocity,vUv,texelSize).xy*texelSize;\n' +
    '  vec4 result=bilerp(uSource,coord,dyeTexelSize);\n' +
    '  #else\n' +
    '  vec2 coord=vUv-dt*texture2D(uVelocity,vUv).xy*texelSize;\n' +
    '  vec4 result=texture2D(uSource,coord);\n' +
    '  #endif\n' +
    '  gl_FragColor=result/(1.+dissipation*dt);\n' +
    '}',
    supportLinearFiltering ? null : ['MANUAL_FILTERING']);

  var displayFSSrc =
    'precision highp float;precision highp sampler2D;\n' +
    'varying vec2 vUv,vL,vR,vT,vB;\n' +
    'uniform sampler2D uTexture;uniform vec2 texelSize;\n' +
    'void main(){\n' +
    '  vec3 c=texture2D(uTexture,vUv).rgb;\n' +
    '  #ifdef SHADING\n' +
    '  float dx=length(texture2D(uTexture,vR).rgb)-length(texture2D(uTexture,vL).rgb);\n' +
    '  float dy=length(texture2D(uTexture,vT).rgb)-length(texture2D(uTexture,vB).rgb);\n' +
    '  vec3 n=normalize(vec3(dx,dy,length(texelSize)));\n' +
    '  c*=clamp(dot(n,vec3(0,0,1))+.7,.7,1.);\n' +
    '  #endif\n' +
    '  gl_FragColor=vec4(c,max(c.r,max(c.g,c.b)));\n' +
    '}';

  var copyProg  = new Prog(baseVS, copyFS);
  var clearProg = new Prog(baseVS, clearFS);
  var splatProg = new Prog(baseVS, splatFS);
  var advProg   = new Prog(baseVS, advFS);
  var divProg   = new Prog(baseVS, divFS);
  var curlProg  = new Prog(baseVS, curlFS);
  var vortProg  = new Prog(baseVS, vortFS);
  var pressProg = new Prog(baseVS, pressFS);
  var gradProg  = new Prog(baseVS, gradFS);
  var displayMat = new Material(baseVS, displayFSSrc);

  function updateKeywords() {
    var kw = config.SHADING ? ['SHADING'] : [];
    displayMat.setKeywords(kw);
  }
  updateKeywords();

  // ── Blit quad ──────────────────────────────────────────────────
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,-1,1,1,1,1,-1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0,1,2,0,2,3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  function blit(target, clear) {
    if (target == null) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      gl.viewport(0, 0, target.width, target.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    }
    if (clear) { gl.clearColor(0,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }

  // ── FBO helpers ────────────────────────────────────────────────
  function createFBO(w, h, fmt) {
    gl.activeTexture(gl.TEXTURE0);
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    var filter = supportLinearFiltering ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt.internalFormat, w, h, 0, fmt.format, fmt.type || halfFloatTexType, null);
    var fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT);
    return {
      texture: tex, fbo: fbo, width: w, height: h,
      texelSizeX: 1/w, texelSizeY: 1/h,
      attach: function(id) { gl.activeTexture(gl.TEXTURE0+id); gl.bindTexture(gl.TEXTURE_2D, tex); return id; }
    };
  }

  function createDoubleFBO(w, h, fmt) {
    var a = createFBO(w, h, fmt), b = createFBO(w, h, fmt);
    return {
      width: w, height: h, texelSizeX: a.texelSizeX, texelSizeY: a.texelSizeY,
      get read(){ return a; }, set read(v){ a=v; },
      get write(){ return b; }, set write(v){ b=v; },
      swap: function(){ var t=a; a=b; b=t; }
    };
  }

  function resizeFBO(target, w, h, fmt) {
    var n = createFBO(w, h, fmt);
    copyProg.bind();
    gl.uniform1i(copyProg.uniforms.uTexture, target.attach(0));
    blit(n);
    return n;
  }

  function resizeDoubleFBO(target, w, h, fmt) {
    if (target.width === w && target.height === h) return target;
    target.read = resizeFBO(target.read, w, h, fmt);
    target.write = createFBO(w, h, fmt);
    target.width = w; target.height = h;
    target.texelSizeX = 1/w; target.texelSizeY = 1/h;
    return target;
  }

  var dye, velocity, divergence, curl, pressure;

  function initFramebuffers() {
    var sim = getResolution(config.SIM_RESOLUTION);
    var dye_ = getResolution(config.DYE_RESOLUTION);
    gl.disable(gl.BLEND);
    if (!dye)      dye      = createDoubleFBO(dye_.width,  dye_.height,  fmtRGBA);
    else           dye      = resizeDoubleFBO(dye,  dye_.width,  dye_.height,  fmtRGBA);
    if (!velocity) velocity = createDoubleFBO(sim.width,   sim.height,   fmtRG);
    else           velocity = resizeDoubleFBO(velocity, sim.width, sim.height, fmtRG);
    divergence = createFBO(sim.width, sim.height, fmtR);
    curl       = createFBO(sim.width, sim.height, fmtR);
    pressure   = createDoubleFBO(sim.width, sim.height, fmtR);
  }
  initFramebuffers();

  // ── Simulation step ────────────────────────────────────────────
  function step(dt) {
    gl.disable(gl.BLEND);

    curlProg.bind();
    gl.uniform2f(curlProg.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(curlProg.uniforms.uVelocity, velocity.read.attach(0));
    blit(curl);

    vortProg.bind();
    gl.uniform2f(vortProg.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(vortProg.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(vortProg.uniforms.uCurl,     curl.attach(1));
    gl.uniform1f(vortProg.uniforms.curl, config.CURL);
    gl.uniform1f(vortProg.uniforms.dt,   dt);
    blit(velocity.write); velocity.swap();

    divProg.bind();
    gl.uniform2f(divProg.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(divProg.uniforms.uVelocity, velocity.read.attach(0));
    blit(divergence);

    clearProg.bind();
    gl.uniform1i(clearProg.uniforms.uTexture, pressure.read.attach(0));
    gl.uniform1f(clearProg.uniforms.value, config.PRESSURE);
    blit(pressure.write); pressure.swap();

    pressProg.bind();
    gl.uniform2f(pressProg.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(pressProg.uniforms.uDivergence, divergence.attach(0));
    for (var i = 0; i < config.PRESSURE_ITERATIONS; i++) {
      gl.uniform1i(pressProg.uniforms.uPressure, pressure.read.attach(1));
      blit(pressure.write); pressure.swap();
    }

    gradProg.bind();
    gl.uniform2f(gradProg.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(gradProg.uniforms.uPressure, pressure.read.attach(0));
    gl.uniform1i(gradProg.uniforms.uVelocity, velocity.read.attach(1));
    blit(velocity.write); velocity.swap();

    advProg.bind();
    gl.uniform2f(advProg.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    if (!supportLinearFiltering)
      gl.uniform2f(advProg.uniforms.dyeTexelSize, velocity.texelSizeX, velocity.texelSizeY);
    var vid = velocity.read.attach(0);
    gl.uniform1i(advProg.uniforms.uVelocity, vid);
    gl.uniform1i(advProg.uniforms.uSource,   vid);
    gl.uniform1f(advProg.uniforms.dt, dt);
    gl.uniform1f(advProg.uniforms.dissipation, config.VELOCITY_DISSIPATION);
    blit(velocity.write); velocity.swap();

    if (!supportLinearFiltering)
      gl.uniform2f(advProg.uniforms.dyeTexelSize, dye.texelSizeX, dye.texelSizeY);
    gl.uniform1i(advProg.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(advProg.uniforms.uSource,   dye.read.attach(1));
    gl.uniform1f(advProg.uniforms.dissipation, config.DENSITY_DISSIPATION);
    blit(dye.write); dye.swap();
  }

  function render() {
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.BLEND);
    var w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    displayMat.bind();
    if (config.SHADING) gl.uniform2f(displayMat.uniforms.texelSize, 1/w, 1/h);
    gl.uniform1i(displayMat.uniforms.uTexture, dye.read.attach(0));
    blit(null);
  }

  // ── Splat ──────────────────────────────────────────────────────
  function splat(x, y, dx, dy, color) {
    splatProg.bind();
    gl.uniform1i(splatProg.uniforms.uTarget, velocity.read.attach(0));
    gl.uniform1f(splatProg.uniforms.aspectRatio, canvas.width / canvas.height);
    gl.uniform2f(splatProg.uniforms.point, x, y);
    gl.uniform3f(splatProg.uniforms.color, dx, dy, 0);
    var r = config.SPLAT_RADIUS / 100;
    if (canvas.width / canvas.height > 1) r *= canvas.width / canvas.height;
    gl.uniform1f(splatProg.uniforms.radius, r);
    blit(velocity.write); velocity.swap();

    gl.uniform1i(splatProg.uniforms.uTarget, dye.read.attach(0));
    gl.uniform3f(splatProg.uniforms.color, color.r, color.g, color.b);
    blit(dye.write); dye.swap();
  }

  // ── Color ──────────────────────────────────────────────────────
  function hexToRGB(hex) {
    var v = hex.replace('#','');
    if (v.length === 3) v = v[0]+v[0]+v[1]+v[1]+v[2]+v[2];
    return {
      r: parseInt(v.slice(0,2),16)/255,
      g: parseInt(v.slice(2,4),16)/255,
      b: parseInt(v.slice(4,6),16)/255
    };
  }
  function HSVtoRGB(h,s,v) {
    var i=Math.floor(h*6),f=h*6-i,p=v*(1-s),q=v*(1-f*s),t=v*(1-(1-f)*s),r,g,b;
    switch(i%6){case 0:r=v;g=t;b=p;break;case 1:r=q;g=v;b=p;break;case 2:r=p;g=v;b=t;break;
      case 3:r=p;g=q;b=v;break;case 4:r=t;g=p;b=v;break;case 5:r=v;g=p;b=q;break;}
    return {r:r,g:g,b:b};
  }
  function generateColor() {
    var c = config.RAINBOW_MODE ? HSVtoRGB(Math.random(),1,1) : hexToRGB(config.COLOR);
    return c;
  }

  // ── Pointer ────────────────────────────────────────────────────
  function Pointer() {
    this.texcoordX = 0; this.texcoordY = 0;
    this.prevTexcoordX = 0; this.prevTexcoordY = 0;
    this.deltaX = 0; this.deltaY = 0;
    this.down = false; this.moved = false;
    this.color = generateColor();
  }
  var pointer = new Pointer();

  function updateDown(posX, posY) {
    pointer.down = true; pointer.moved = false;
    pointer.texcoordX = posX / canvas.width;
    pointer.texcoordY = 1 - posY / canvas.height;
    pointer.prevTexcoordX = pointer.texcoordX;
    pointer.prevTexcoordY = pointer.texcoordY;
    pointer.deltaX = 0; pointer.deltaY = 0;
    pointer.color = generateColor();
    // burst on click
    var c = generateColor(); c.r *= 10; c.g *= 10; c.b *= 10;
    splat(pointer.texcoordX, pointer.texcoordY,
      10*(Math.random()-.5)*config.SPLAT_FORCE/1000,
      30*(Math.random()-.5)*config.SPLAT_FORCE/1000, c);
  }

  function updateMove(posX, posY) {
    pointer.prevTexcoordX = pointer.texcoordX;
    pointer.prevTexcoordY = pointer.texcoordY;
    pointer.texcoordX = posX / canvas.width;
    pointer.texcoordY = 1 - posY / canvas.height;
    var ar = canvas.width / canvas.height;
    pointer.deltaX = (pointer.texcoordX - pointer.prevTexcoordX) * (ar < 1 ? ar : 1);
    pointer.deltaY = (pointer.texcoordY - pointer.prevTexcoordY) / (ar > 1 ? ar : 1);
    pointer.moved = Math.abs(pointer.deltaX) > 0 || Math.abs(pointer.deltaY) > 0;
  }

  // ── Main loop ──────────────────────────────────────────────────
  var lastTime = Date.now();
  var colorTimer = 0;

  function frame() {
    var now = Date.now();
    var dt = Math.min((now - lastTime) / 1000, 0.016666);
    lastTime = now;

    // resize
    var w = scaleByPixelRatio(canvas.clientWidth);
    var h = scaleByPixelRatio(canvas.clientHeight);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      initFramebuffers();
    }

    // color cycling
    colorTimer += dt * config.COLOR_UPDATE_SPEED;
    if (colorTimer >= 1) {
      colorTimer = wrap(colorTimer, 0, 1);
      pointer.color = generateColor();
    }

    // apply pointer
    if (pointer.moved) {
      pointer.moved = false;
      splat(pointer.texcoordX, pointer.texcoordY,
        pointer.deltaX * config.SPLAT_FORCE,
        pointer.deltaY * config.SPLAT_FORCE,
        pointer.color);
    }

    step(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ── Events ─────────────────────────────────────────────────────
  window.addEventListener('mousedown', function(e) {
    updateDown(scaleByPixelRatio(e.clientX), scaleByPixelRatio(e.clientY));
  });
  window.addEventListener('mousemove', function(e) {
    updateMove(scaleByPixelRatio(e.clientX), scaleByPixelRatio(e.clientY));
  });
  window.addEventListener('touchstart', function(e) {
    var t = e.targetTouches[0];
    updateDown(scaleByPixelRatio(t.clientX), scaleByPixelRatio(t.clientY));
  }, { passive: true });
  window.addEventListener('touchmove', function(e) {
    var t = e.targetTouches[0];
    updateMove(scaleByPixelRatio(t.clientX), scaleByPixelRatio(t.clientY));
  }, { passive: true });
  window.addEventListener('touchend', function() { pointer.down = false; });

  requestAnimationFrame(frame);
})();
