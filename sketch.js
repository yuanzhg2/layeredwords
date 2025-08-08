// sketch.js

let typos = [];
let cursorVisible = true,
  lastBlink = 0;
let inputElem,
  composing = false;
let fontSC,
  fontTC,
  fontHK,
  fontJP,
  defaultChineseFont;

// 自动删除状态（Ctrl+Z 触发）
let autoDeleting = false;
let autoDeleteInitial = 0;
let autoDeleteTimerID = null;

// ——删除总时长 & 节奏控制（可按需调参）——
let autoDeleteStartTS = 0;        // 本轮删除开始时间（performance.now）
let deleteCarry = 0;              // 小数累积，避免每步取整造成抖动
const TARGET_DELETE_MS  = 10000;  // 目标总时长：10 秒
const STEP_MS           = 50;     // 调度心跳：50ms 一次（看起来像逐字退）
const MULTI_THRESHOLD   = 200;    // 超过 200 字才启用批量（≤200 保持逐字）

// ——尾段“慢下来”参数（与你原手感一致：平方缓动）——
const TAIL_COUNT        = 10;     // 最后几个字进入慢删
const TAIL_MIN_DELAY    = 50;     // 尾段最小延迟（ms）
const TAIL_MAX_DELAY    = 400;    // 尾段最大延迟（ms）

// ——早期权重：一开始更“狠”一点，越删越温和（让节奏更自然）——
const EARLY_BIAS        = 0.6;    // 0~1 之间更自然；调大=前期更快

// instruction 控制
let instructionOpacity = 1;
let instructionTarget = 1;
let lastInputTimestamp = Date.now();
const INACTIVITY_MS = 8000; // x 秒没输入后显现

// 文字高度占比与上移偏移
const TEXT_RATIO = 0.65;
const Y_OFFSET = -50;

// 英文字符随机旋转角度（单位：度）与偏移（单位：像素）
const ENG_ROTATE_DEG =  0;    // 最多
const ENG_OFFSET_PX  =  0;   // 最多

function preload() {
  fontTC = loadFont('assets/NotoSerifCJKtc-Light.otf');
  fontJP = loadFont('assets/NotoSerifCJKjp-Light.otf');
}

function setup() {
  createCanvas(windowWidth, windowHeight);
  background(255);
  textAlign(CENTER, CENTER);

  // 初始化提示文本（中/英文）
  initInstructionText();
  initDeleteHintText();

  // 默认用繁体字体以兼容简/繁
  defaultChineseFont = fontTC;

  // 隐藏输入框
  inputElem = select('#textInput')?.elt || null;
  if (inputElem) inputElem.focus();

  // 监听中文 IME 合成
  if (inputElem) {
    inputElem.addEventListener('compositionstart', () => {
      composing = true;
    });
    inputElem.addEventListener('compositionend', e => {
      composing = false;
      if (e.data) addTypo(e.data);
      inputElem.value = '';
      lastInputTimestamp = Date.now();
      instructionTarget = 0;
    });

    // 监听英文/数字/标点输入
    inputElem.addEventListener('input', e => {
      if (!composing && inputElem.value) {
        addTypo(inputElem.value);
        inputElem.value = '';
      }
      lastInputTimestamp = Date.now();
      instructionTarget = 0;
    });

    // Backspace 逐字删 & Ctrl+Shift+S 保存
    inputElem.addEventListener('keydown', e => {
      if (e.key === 'Backspace' && inputElem.value === '') {
        e.preventDefault();
        if (typos.length > 0) {
          let last = typos[typos.length - 1];
          if (last.txt.length > 1) last.txt = last.txt.slice(0, -1);
          else typos.pop();
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveHighRes();
      }
    });
  }
}

// 初始化左上和右上提示文字
function initInstructionText() {
  const lang = navigator.language || navigator.userLanguage || '';
  const step1Elem = document.getElementById('step1');
  const step2Elem = document.getElementById('step2');
  if (step1Elem && step2Elem) {
    if (lang.startsWith('zh')) {
      step1Elem.textContent = '1. 输入想说的话';
      step2Elem.textContent = '2. 保存至图片 Ctrl+Shift+S';
    } else {
      step1Elem.textContent = '1. Type what you want to say';
      step2Elem.textContent = '2. Save as image: Ctrl+Shift+S';
    }
  }
}

function initDeleteHintText() {
  const lang = navigator.language || navigator.userLanguage || '';
  const delElem = document.getElementById('deleteHint');
  if (!delElem) return;
  if (lang.startsWith('zh')) {
    delElem.textContent = '删除所有文字：Ctrl+Z';
  } else {
    delElem.textContent = 'To delete whole text: Ctrl+Z';
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}

function draw() {
  background(255);
  const fontSize = height * TEXT_RATIO;

  // 中心对齐，让 text() 绘制时以字符中心为原点
  textAlign(CENTER, CENTER);

  noFill();
  stroke(0);
  strokeWeight(1);

  // 绘制所有叠印文字
  for (let t of typos) {
    // 保留原有中/日文字切换
    if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(t.txt)) {
      textFont(fontJP);
    } else {
      textFont(defaultChineseFont);
    }
    textSize(fontSize);

    push();
    // 整体抖动偏移
    translate(width/2 + t.xoff, height/2 + t.yoff + Y_OFFSET);

    // 逐字绘制
    for (let i = 0; i < t.txt.length; i++) {
      const ch = t.txt[i];
      const p  = t.props[i];
      push();
      // 先平移微偏移（不影响后续旋转中心）
      translate(p.dx, p.dy);
      // 绕自身中心旋转
      rotate(radians(p.rotate));
      text(ch, 0, 0);
      pop();
    }
    pop();
  }

  // 光标闪烁
  if (millis() - lastBlink > 500) {
    cursorVisible = !cursorVisible;
    lastBlink = millis();
  }
  if (cursorVisible) {
    const txt = inputElem?.value || '';
    textFont(defaultChineseFont);
    textSize(fontSize);
    const w = Math.max(0, textWidth(txt));
    const cursorH = fontSize * 0.5;
    const x = width / 2 + w / 2;
    const centerY = height / 2 + Y_OFFSET;
    strokeWeight(1);
    line(x, centerY - cursorH / 2, x, centerY + cursorH / 2);
  }

  // instruction 淡入淡出逻辑
  const now = Date.now();
  if (now - lastInputTimestamp > INACTIVITY_MS) {
    instructionTarget = 1;
  }
  const SPEED = 0.4;
  instructionOpacity += (instructionTarget - instructionOpacity) * SPEED;
  instructionOpacity = Math.max(0, Math.min(1, instructionOpacity));
  const instr = document.getElementById('instruction');
  if (instr) {
    instr.style.opacity = instructionOpacity.toFixed(3);
  }
}

function keyPressed() {
  // 保留原逻辑（实际保存由 inputElem 和全局监听处理）
}

function mousePressed() {
  if (inputElem) inputElem.focus();
}

function addTypo(txt) {
  // 用字符码 + 索引 构造一个伪随机种子
  const props = [...txt].map((ch, i) => {
    const code = ch.codePointAt(0);
    // 旋转：把 code 和索引混合后映射到 [-ENG_ROTATE_DEG, +ENG_ROTATE_DEG]
    const angle = map(
      (code * 31 + i * 17) % 360,
      0, 359,
      -ENG_ROTATE_DEG,
      ENG_ROTATE_DEG
    );
    // 偏移：同理从 code 派生出一个 x、y
    const dx = map(
      (code * 13 + i * 23) % 100,
      0, 99,
      -ENG_OFFSET_PX,
      ENG_OFFSET_PX
    );
    const dy = map(
      (code * 37 + i * 29) % 100,
      0, 99,
      -ENG_OFFSET_PX,
      ENG_OFFSET_PX
    );
    return { rotate: angle, dx, dy };
  });

  typos.push({
    txt,
    xoff: random(-5,5),
    yoff: random(-5,5),
    props
  });
}

// 高分辨率 PNG 保存：文字高度 70%，整体块顶端对齐 10mm 并下移少量
function saveHighRes() {
  const PAPER = 'A3'; // 或 'A3'
  const DPI = 300;
  const mmToIn = mm => mm / 25.4;

  let w_in, h_in;
  if (PAPER === 'A4') {
    w_in = mmToIn(210);
    h_in = mmToIn(297);
  } else if (PAPER === 'A3') {
    w_in = mmToIn(297);
    h_in = mmToIn(420);
  } else {
    w_in = width / 96;
    h_in = height / 96;
  }

  const exportW = Math.round(w_in * DPI);
  const exportH = Math.round(h_in * DPI);
  const topMarginPx = (10 / 25.4) * DPI; // 10mm 顶部空白
  const EXTRA_DOWN_MM = 38; // 微调向下 x mm
  const extraDownPx = (EXTRA_DOWN_MM / 25.4) * DPI;

  let off = createGraphics(exportW, exportH);
  off.pixelDensity(1);
  off.background(255);
  off.textAlign(CENTER, CENTER);
  off.noFill();
  off.stroke(0);
  off.strokeWeight(1 * (DPI / 72));

  // 目标文字高度
  let fontSize = exportH * 0.70;

  // 先用默认中文字体测量块高度
  off.textFont(defaultChineseFont);
  off.textSize(fontSize);
  const ascent = off.textAscent();
  const descent = off.textDescent();
  const blockHeight = ascent + descent;
  const halfH = blockHeight / 2;

  // baseCenterY 使得文字块顶部在 topMarginPx
  const baseCenterY = topMarginPx + halfH;

  // 缩放偏移比例（screen -> export）
  const scaleFactor = exportH / height;

  // 算出所有 typos 中最小 top（含 yoff 和 Y_OFFSET）
  let minTop = Infinity;
  for (let t of typos) {
    const tyPos = baseCenterY + (t.yoff * scaleFactor) + (Y_OFFSET * scaleFactor);
    const topOfThis = tyPos - halfH;
    if (topOfThis < minTop) minTop = topOfThis;
  }

  // 纠正使最小 top 对齐 topMarginPx
  const deltaY = topMarginPx - minTop;
  const finalCenterY = baseCenterY + deltaY + extraDownPx;

  // 绘制所有叠印文字
  for (let t of typos) {
    if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(t.txt)) {
      off.textFont(fontJP);
    } else {
      off.textFont(defaultChineseFont);
    }
    off.textSize(fontSize);
    off.push();
    const tx = exportW / 2 + (t.xoff * scaleFactor);
    const tyPos = finalCenterY + (t.yoff * scaleFactor) + (Y_OFFSET * scaleFactor);
    off.translate(tx, tyPos);
    for (let ch of t.txt) {
      off.text(ch, 0, 0);
    }
    off.pop();
  }

  // 导出 PNG
  const canvas = off.canvas || off.elt;
  if (canvas && canvas.toBlob) {
    canvas.toBlob(blob => {
      const name = `poster_${PAPER}_${exportW}x${exportH}.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setTimeout(() => {
        if (inputElem) {
          inputElem.blur();
          inputElem.focus();
        }
      }, 100);
    }, 'image/png');
  } else {
    off.save(`poster_${PAPER}`, 'png');
    setTimeout(() => {
      if (inputElem) {
        inputElem.blur();
        inputElem.focus();
      }
    }, 100);
  }
}

/* ========= 删除调度：从一开始按比例批量，最后尾段慢删 =========
   目标：总时长≈10s；>200字时开场就“删得多”，逐步放缓；尾段保持平方缓动慢删。
*/
function scheduleNextAutoDelete() {
  if (!autoDeleting) return;

  // 剩余总字符
  let remaining = typos.reduce((sum, t) => sum + t.txt.length, 0);
  if (remaining <= 0) { autoDeleting = false; return; }

  const now = performance.now();
  const elapsed = now - autoDeleteStartTS;

  // ——预估尾段所需时长（平方缓动离散求和）——
  function estimateTailTime(count) {
    let total = 0;
    for (let r = count; r >= 1; r--) {
      const frac = r / count;               // 1 -> 0
      const eased = 1 - Math.pow(frac, 2);  // 平方缓动
      total += TAIL_MIN_DELAY + (TAIL_MAX_DELAY - TAIL_MIN_DELAY) * eased;
    }
    return total;
  }
  const tailMs = estimateTailTime(Math.min(TAIL_COUNT, remaining));

  // ——尾段：只剩 TAIL_COUNT 时，进入慢删（与原手感一致）——
  if (remaining <= TAIL_COUNT) {
    const last = typos[typos.length - 1];
    if (last) {
      if (last.txt.length > 1) last.txt = last.txt.slice(0, -1);
      else typos.pop();
    }

    const nextRemain = remaining - 1;
    const frac = Math.max(0, nextRemain) / TAIL_COUNT;
    const eased = 1 - Math.pow(frac, 2);
    const delay = TAIL_MIN_DELAY + (TAIL_MAX_DELAY - TAIL_MIN_DELAY) * eased;

    autoDeleteTimerID = setTimeout(scheduleNextAutoDelete, delay);
    return;
  }

  // ——批量阶段：从一开始就按比例批量，越多删越多——
  const timeLeft = Math.max(0, TARGET_DELETE_MS - elapsed);
  let bulkTimeLeft = timeLeft - tailMs;

  // 如果 bulk 阶段时间不够，先把文本压到尾段规模
  if (bulkTimeLeft <= 0) {
    let need = remaining - TAIL_COUNT;
    while (need-- > 0 && typos.length > 0) {
      const last = typos[typos.length - 1];
      if (!last) break;
      if (last.txt.length > 1) last.txt = last.txt.slice(0, -1);
      else typos.pop();
    }
    setTimeout(scheduleNextAutoDelete, STEP_MS);
    return;
  }

  const stepsLeft = Math.max(1, Math.ceil(bulkTimeLeft / STEP_MS));
  // 均匀需要：每步应删除 (remaining - TAIL_COUNT) / stepsLeft
  let baseNeed = (remaining - TAIL_COUNT) / stepsLeft;

  // 早期偏置：前期更快（按“剩余占总量”的比例加权）
  const remainRatio = Math.min(1, Math.max(0, remaining / Math.max(1, autoDeleteInitial)));
  const weight = 1 + EARLY_BIAS * remainRatio;   // 1 → 1+EARLY_BIAS
  let desired = baseNeed * weight;

  // 用小数累积保证总体精确
  deleteCarry += desired;
  let deleteCount = Math.floor(deleteCarry);
  deleteCarry -= deleteCount;

  // 最小保证：≤200 字保持逐字；>200 字确保至少删 2 个更自然
  if (remaining <= MULTI_THRESHOLD) deleteCount = Math.max(1, deleteCount);
  else deleteCount = Math.max(2, deleteCount);

  // 不要删过头（保留尾段）
  deleteCount = Math.min(deleteCount, Math.max(1, remaining - TAIL_COUNT));

  // 执行删除
  for (let k = 0; k < deleteCount && typos.length > 0; k++) {
    const last = typos[typos.length - 1];
    if (!last) break;
    if (last.txt.length > 1) last.txt = last.txt.slice(0, -1);
    else typos.pop();
  }

  // 正常心跳推进
  setTimeout(scheduleNextAutoDelete, STEP_MS);
}

// 全局保底：Ctrl+Shift+S 触发保存，Ctrl+Z删除
window.addEventListener('keydown', e => {
  // Ctrl+Z 启动自动逐字删除（不打断、再次按无影响）
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (!autoDeleting && typos.length > 0) {
      autoDeleting = true;
      autoDeleteInitial = typos.reduce((sum, t) => sum + t.txt.length, 0);
      autoDeleteStartTS = performance.now(); // 记录开始时间
      deleteCarry = 0;                       // 重置累积
      scheduleNextAutoDelete();
    }
    return;
  }

  // 保存快捷键：Ctrl+Shift+S
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveHighRes();
    return;
  }

  // 其他按键只是确保输入框聚焦（不取消自动删除）
  if (inputElem && document.activeElement !== inputElem) {
    inputElem.focus();
  }
});

// 负责判断要不要堆叠：窄到 instruction 和 deleteHint 在右上正常位置重叠时堆叠，空间恢复时取消
function updateHintLayout() {
  const instrEl = document.getElementById('instruction');
  const delEl = document.getElementById('deleteHint');
  if (!instrEl || !delEl) return;

  const instrRect = instrEl.getBoundingClientRect();
  const delRect = delEl.getBoundingClientRect();

  const MIN_GAP = 16; // 预留间隙
  const RIGHT_MARGIN = 30; // 与 CSS 中 right:30px 对应
  // 计算如果 deleteHint 处于“未堆叠”状态时它的 left（即它应该在右上时的 x）
  const unstackedLeft = window.innerWidth - RIGHT_MARGIN - delRect.width;

  // 判断 instruction 右边是否挤到那个位置（考虑最小间隙）
  if (instrRect.right + MIN_GAP >= unstackedLeft) {
    if (!delEl.classList.contains('stacked')) {
      delEl.classList.add('stacked');
    }
  } else {
    if (delEl.classList.contains('stacked')) {
      delEl.classList.remove('stacked');
    }
  }
}

// 启动和保持更新
updateHintLayout();
window.addEventListener('resize', updateHintLayout);

// 监测内容或尺寸微调导致布局变化
const resizeObs = new ResizeObserver(updateHintLayout);
const instrEl = document.getElementById('instruction');
const delEl = document.getElementById('deleteHint');
if (instrEl) resizeObs.observe(instrEl);
if (delEl) resizeObs.observe(delEl);

// 保险：逐帧检查（可以保留，确保极端情况下恢复）
function tickLayout() {
  updateHintLayout();
  requestAnimationFrame(tickLayout);
}
tickLayout();