(function () {
  const cfg = window.APP_CONFIG || {};
  const SUBJECT_ORDER = [
    'ภาษาไทย',
    'คณิตศาสตร์',
    'วิทยาศาสตร์และเทคโนโลยี',
    'สังคมศึกษา ศาสนา และวัฒนธรรม',
    'สุขศึกษาและพลศึกษา',
    'ศิลปะ',
    'การงานอาชีพ',
    'ภาษาต่างประเทศ'
  ];
  const GRADE_ORDER = ['ป.1', 'ป.2', 'ป.3', 'ป.4', 'ป.5', 'ป.6', 'ม.1', 'ม.2', 'ม.3'];
  const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';

  let allData = [];
  let visibleData = [];
  let activeType = '';
  let selectedIds = new Set();
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  // Utility: escape HTML
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Utility: normalize Thai digits -> Arabic digits for flexible search
  function toArabicDigits(str) {
    return String(str ?? '').replace(/[๐-๙]/g, (ch) => String(THAI_DIGITS.indexOf(ch)));
  }

  // Highlight query matches even across Thai/Arabic numeral variants
  function highlightText(text, rawQuery) {
    const src = String(text ?? '');
    const q = toArabicDigits(rawQuery).trim().toLowerCase();
    if (!q) return esc(src);

    const norm = toArabicDigits(src).toLowerCase();
    const ranges = [];
    let from = 0;
    while (from < norm.length) {
      const idx = norm.indexOf(q, from);
      if (idx === -1) break;
      ranges.push([idx, idx + q.length]);
      from = idx + q.length;
    }
    if (!ranges.length) return esc(src);

    let out = '';
    let cursor = 0;
    for (const [start, end] of ranges) {
      out += esc(src.slice(cursor, start));
      out += '<mark>' + esc(src.slice(start, end)) + '</mark>';
      cursor = end;
    }
    out += esc(src.slice(cursor));
    return out;
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function loadSavedSelection() {
    try {
      const raw = localStorage.getItem(cfg.storageKey || 'kss_indicators_selected_v1');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) selectedIds = new Set(arr);
      }
    } catch (_) {
      selectedIds = new Set();
    }
  }

  function saveSelection() {
    try {
      localStorage.setItem(
        cfg.storageKey || 'kss_indicators_selected_v1',
        JSON.stringify([...selectedIds])
      );
    } catch (_) {
      // ignore storage errors
    }
  }

  function formatThaiDateTime(date) {
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yyyy = date.getFullYear() + 543;
    const hh = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
  }

  // Basic RFC-4180 CSV parser for optional Google Sheet CSV connection
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cur = '';
    let inQuotes = false;
    const s = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cur.trim());
        cur = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(cur.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.length || row.length) {
      row.push(cur.trim());
      if (row.some((c) => c !== '')) rows.push(row);
    }
    if (rows.length < 2) return [];
    const headers = rows[0];
    return rows.slice(1).map((r, idx) => {
      const obj = {};
      headers.forEach((h, i) => {
        obj[h] = r[i] ?? '';
      });
      return {
        id: obj.id || `row-${idx + 1}`,
        subject: obj.subject || obj['กลุ่มสาระ'] || '',
        subjectCode: obj.subjectCode || obj['รหัสกลุ่มสาระ'] || '',
        grade: obj.grade || obj['ระดับชั้น'] || '',
        strand: obj.strand || obj['สาระ'] || '',
        standardCode: obj.standardCode || obj['มาตรฐาน'] || '',
        standardDesc: obj.standardDesc || obj['คำอธิบายมาตรฐาน'] || '',
        group: Number(obj.group || obj['กลุ่มที่'] || 1) || 1,
        code: obj.code || obj['รหัสตัวชี้วัด'] || '',
        text: obj.text || obj['ตัวชี้วัด'] || '',
        type: obj.type || obj['ประเภท'] || 'ระหว่างทาง'
      };
    });
  }

  function applyBranding() {
    if (cfg.title) {
      $('siteTitle').textContent = cfg.title;
      document.title = cfg.title;
    }
    if (typeof cfg.subtitle === 'string') $('siteSubtitle').textContent = cfg.subtitle;
    if (cfg.footerOrg) $('footerOrg').textContent = cfg.footerOrg;
    if (cfg.footerDev) $('footerDev').textContent = cfg.footerDev;
    if (cfg.footerCopy) $('footerCopy').textContent = cfg.footerCopy;
  }

  function sortByOrder(items, order) {
    return [...items].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, 'th');
    });
  }

  function populateBaseFilters() {
    const subjects = sortByOrder(new Set(allData.map((d) => d.subject)), SUBJECT_ORDER);
    const grades = sortByOrder(new Set(allData.map((d) => d.grade)), GRADE_ORDER);

    const subjSel = $('subject');
    subjSel.innerHTML = '<option value="">ทุกกลุ่มสาระ</option>' +
      subjects.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');

    const gradeSel = $('grade');
    gradeSel.innerHTML = '<option value="">ทุกชั้น</option>' +
      grades.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');

    updateStandardOptions();
  }

  function updateStandardOptions() {
    const subject = $('subject').value;
    const prev = $('standard').value;
    const map = new Map();

    allData.forEach((d) => {
      if (subject && d.subject !== subject) return;
      if (!map.has(d.standardCode)) {
        map.set(d.standardCode, d.standardDesc || '');
      }
    });

    const codes = [...map.keys()].sort((a, b) => a.localeCompare(b, 'th'));
    const stdSel = $('standard');
    stdSel.innerHTML =
      '<option value="">ทุกมาตรฐาน</option>' +
      codes
        .map((c) => {
          const desc = map.get(c);
          const shortDesc = desc.length > 48 ? desc.slice(0, 48) + '…' : desc;
          const label = shortDesc ? `${c} ${shortDesc}` : c;
          return `<option value="${esc(c)}">${esc(label)}</option>`;
        })
        .join('');

    if (map.has(prev)) {
      stdSel.value = prev;
    } else {
      stdSel.value = '';
    }
  }

  function getFiltered() {
    const rawQ = $('q').value;
    const q = toArabicDigits(rawQ).trim().toLowerCase();
    const subject = $('subject').value;
    const grade = $('grade').value;
    const standard = $('standard').value;

    return allData.filter((d) => {
      if (subject && d.subject !== subject) return false;
      if (grade && d.grade !== grade) return false;
      if (standard && d.standardCode !== standard) return false;
      if (activeType && d.type !== activeType) return false;
      if (q) {
        const hay = toArabicDigits(
          `${d.code} ${d.text} ${d.subject} ${d.grade} ${d.strand} ${d.standardCode} ${d.standardDesc} กลุ่มที่ ${d.group}`
        ).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function sortItems(items) {
    return [...items].sort((a, b) => {
      const sDiff = SUBJECT_ORDER.indexOf(a.subject) - SUBJECT_ORDER.indexOf(b.subject);
      if (sDiff !== 0) return sDiff;
      const gDiff = GRADE_ORDER.indexOf(a.grade) - GRADE_ORDER.indexOf(b.grade);
      if (gDiff !== 0) return gDiff;
      const stDiff = a.standardCode.localeCompare(b.standardCode, 'th');
      if (stDiff !== 0) return stDiff;
      if (a.group !== b.group) return a.group - b.group;
      return toArabicDigits(a.code).localeCompare(toArabicDigits(b.code), 'th');
    });
  }

  function renderItemCard(d, rawQ) {
    const isBetween = d.type === 'ระหว่างทาง';
    const isChecked = selectedIds.has(d.id);
    const badgeClass = isBetween ? 'between' : 'final';
    return `
      <article class="item ${isBetween ? 'is-between' : ''} ${isChecked ? 'is-selected' : ''}" data-id="${esc(d.id)}">
        <input
          type="checkbox"
          data-check="${esc(d.id)}"
          aria-label="เลือก ${esc(d.code)}"
          ${isChecked ? 'checked' : ''}
        />
        <div class="code">
          ${highlightText(d.code, rawQ)}
          <div class="meta">${esc(d.subject)}</div>
        </div>
        <div class="txt">
          ${highlightText(d.text, rawQ)}
          <div class="meta">${esc(d.strand)} | กลุ่มที่ ${esc(d.group)}</div>
        </div>
        <div class="side">
          <span class="badge ${badgeClass}">${esc(d.type)}</span>
          <button type="button" class="link" data-pathway="${esc(d.id)}">ดูความเชื่อมโยง</button>
        </div>
      </article>
    `;
  }

  function updateStatsAndSelectionBar() {
    const between = visibleData.filter((d) => d.type === 'ระหว่างทาง').length;
    const finalCount = visibleData.filter((d) => d.type === 'ปลายทาง').length;
    $('sAll').textContent = String(visibleData.length);
    $('sBetween').textContent = String(between);
    $('sFinal').textContent = String(finalCount);

    $('selInfo').innerHTML = `เลือกไว้ <strong>${selectedIds.size}</strong> รายการ`;

    const allVisSelected =
      visibleData.length > 0 && visibleData.every((d) => selectedIds.has(d.id));
    $('selVisible').textContent = allVisSelected
      ? 'ยกเลิกที่แสดงทั้งหมด'
      : 'เลือกทั้งหมดที่แสดง';
  }

  function render() {
    const rawQ = $('q').value;
    const groupBy = $('groupBy').value;
    visibleData = sortItems(getFiltered());
    updateStatsAndSelectionBar();

    const container = $('results');
    if (!visibleData.length) {
      container.innerHTML = `
        <div class="empty">
          <strong>ไม่พบตัวชี้วัดตามเงื่อนไข</strong>
          <span>ลองเปลี่ยนคำค้นหาหรือกดปุ่ม “ล้างตัวกรอง” เพื่อดูข้อมูลทั้งหมด</span>
        </div>
      `;
      return;
    }

    if (groupBy === 'none') {
      container.innerHTML =
        '<div class="group-list">' +
        visibleData.map((d) => renderItemCard(d, rawQ)).join('') +
        '</div>';
      return;
    }

    const groups = new Map();
    for (const d of visibleData) {
      const key =
        groupBy === 'standard'
          ? `${d.subject}|||${d.grade}|||${d.standardCode}`
          : `${d.subject}|||${d.grade}|||กลุ่มที่ ${d.group}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }

    const html = [];
    for (const items of groups.values()) {
      const first = items[0];
      if (groupBy === 'standard') {
        html.push(`
          <div class="group-block">
            <h2 class="group-title">${esc(first.subject)} ชั้น ${esc(first.grade)} มาตรฐาน ${esc(first.standardCode)}</h2>
            ${first.standardDesc ? `<p class="std">${esc(first.standardDesc)}</p>` : ''}
            <div class="group-list">
              ${items.map((d) => renderItemCard(d, rawQ)).join('')}
            </div>
          </div>
        `);
      } else {
        const sortedChain = [...items].sort((a, b) => {
          if (a.type === b.type) {
            return toArabicDigits(a.code).localeCompare(toArabicDigits(b.code), 'th');
          }
          return a.type === 'ระหว่างทาง' ? -1 : 1;
        });
        html.push(`
          <div class="group-block">
            <h2 class="group-title">${esc(first.subject)} ชั้น ${esc(first.grade)} กลุ่มที่ ${esc(first.group)}</h2>
            <div class="group-list">
              ${sortedChain.map((d) => renderItemCard(d, rawQ)).join('')}
            </div>
          </div>
        `);
      }
    }

    container.innerHTML = html.join('');
  }

  // Drawer helpers
  function openDrawer(html) {
    $('drawerBody').innerHTML = html;
    $('backdrop').hidden = false;
    requestAnimationFrame(() => {
      $('backdrop').classList.add('open');
      $('drawer').classList.add('open');
      $('drawer').setAttribute('aria-hidden', 'false');
    });
  }

  function closeDrawer() {
    $('drawer').classList.remove('open');
    $('backdrop').classList.remove('open');
    $('drawer').setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!$('drawer').classList.contains('open')) {
        $('backdrop').hidden = true;
      }
    }, 220);
  }

  function openPathwayDrawer(itemId) {
    const target = allData.find((d) => d.id === itemId);
    if (!target) return;

    const chain = allData.filter(
      (d) =>
        d.subject === target.subject &&
        d.grade === target.grade &&
        d.strand === target.strand &&
        d.group === target.group
    );
    const betweenList = chain.filter((d) => d.type === 'ระหว่างทาง');
    const finalList = chain.filter((d) => d.type === 'ปลายทาง');

    const renderList = (list) => {
      if (!list.length) {
        return '<p class="meta">ไม่มีตัวชี้วัดในประเภทนี้สำหรับกลุ่มที่เลือก</p>';
      }
      return (
        '<ul class="drawer-list">' +
        list
          .map((d) => {
            const isBetween = d.type === 'ระหว่างทาง';
            return `
              <li class="drawer-item ${isBetween ? 'is-between' : ''}">
                <label class="drawer-item-check">
                  <input type="checkbox" data-drawer-check="${esc(d.id)}" ${selectedIds.has(d.id) ? 'checked' : ''} />
                  <div>
                    <div class="code">${esc(d.code)}</div>
                    <div class="txt">${esc(d.text)}</div>
                  </div>
                </label>
                <span class="badge ${isBetween ? 'between' : 'final'}">${esc(d.type)}</span>
              </li>
            `;
          })
          .join('') +
        '</ul>'
      );
    };

    openDrawer(`
      <h2>${esc(target.subject)} ชั้น ${esc(target.grade)} กลุ่มที่ ${esc(target.group)}</h2>
      <p class="sub">${esc(target.strand)} • มาตรฐาน ${esc(target.standardCode)}</p>
      <div class="drawer-actions">
        <button type="button" class="btn-primary btn-sm" data-select-chain="${esc(target.id)}">เลือกทั้งกลุ่มนี้ (${chain.length})</button>
      </div>
      <h3 class="between-h">ตัวชี้วัดระหว่างทาง (ประเมินเพื่อพัฒนา)</h3>
      ${renderList(betweenList)}
      <div class="flow-arrow">↓ นำไปสู่การประเมินผล</div>
      <h3 class="final-h">ตัวชี้วัดปลายทาง (ประเมินเพื่อตัดสินผล)</h3>
      ${renderList(finalList)}
    `);
  }

  function openSelectionDrawer() {
    const chosen = sortItems(allData.filter((d) => selectedIds.has(d.id)));
    const listHtml = chosen.length
      ? '<ul class="drawer-list">' +
        chosen
          .map((d) => {
            const isBetween = d.type === 'ระหว่างทาง';
            return `
              <li class="drawer-item ${isBetween ? 'is-between' : ''}">
                <div>
                  <div class="code">${esc(d.code)} <span class="meta">• ${esc(d.subject)} (${esc(d.grade)})</span></div>
                  <div class="txt">${esc(d.text)}</div>
                </div>
                <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
                  <span class="badge ${isBetween ? 'between' : 'final'}">${esc(d.type)}</span>
                  <button type="button" class="link" data-remove-sel="${esc(d.id)}">นำออก</button>
                </div>
              </li>
            `;
          })
          .join('') +
        '</ul>'
      : `<div class="empty"><strong>ยังไม่ได้เลือกตัวชี้วัด</strong><span>ติ๊กถูกหน้าตัวชี้วัดที่ต้องการ เพื่อจัดทำร่างโครงสร้างรายวิชา</span></div>`;

    openDrawer(`
      <h2>รายการที่เลือกไว้ ${chosen.length} รายการ</h2>
      <p class="sub">ใช้เป็นร่างสำหรับกำหนดโครงสร้างรายวิชาหรือหน่วยการเรียนรู้</p>
      <div class="drawer-actions">
        <button type="button" id="btnExportSelCsv" class="btn-primary btn-sm" ${chosen.length ? '' : 'disabled'}>ส่งออก CSV</button>
        <button type="button" id="btnCopySel" class="btn-outline btn-sm" ${chosen.length ? '' : 'disabled'}>คัดลอกเป็นข้อความ</button>
        <button type="button" id="btnPrintSel" class="btn-outline btn-sm" ${chosen.length ? '' : 'disabled'}>พิมพ์รายการ</button>
        <button type="button" id="btnClearSel" class="btn-outline btn-danger btn-sm" ${chosen.length ? '' : 'disabled'}>ล้างรายการ</button>
      </div>
      ${listHtml}
    `);
  }

  function exportCsv(items, filename) {
    if (!items.length) {
      showToast('ไม่มีข้อมูลสำหรับส่งออก');
      return;
    }
    const headers = [
      'รหัสตัวชี้วัด',
      'กลุ่มสาระการเรียนรู้',
      'ระดับชั้น',
      'สาระ',
      'มาตรฐาน',
      'กลุ่มที่',
      'ประเภทตัวชี้วัด',
      'คำอธิบายตัวชี้วัด'
    ];
    const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      headers.map(csvEscape).join(','),
      ...items.map((d) =>
        [
          d.code,
          d.subject,
          d.grade,
          d.strand,
          d.standardCode,
          d.group,
          d.type,
          d.text
        ]
          .map(csvEscape)
          .join(',')
      )
    ];
    // UTF-8 BOM for proper Thai rendering in Microsoft Excel
    const blob = new Blob(['\uFEFF' + rows.join('\r\n')], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`ส่งออกไฟล์ ${filename} เรียบร้อย (${items.length} รายการ)`);
  }

  async function copySelectionText(items) {
    const lines = items.map(
      (d, i) => `${i + 1}. [${d.type}] ${d.code} — ${d.text} (${d.subject} ${d.grade})`
    );
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast(`คัดลอก ${items.length} รายการเรียบร้อยแล้ว`);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(`คัดลอก ${items.length} รายการเรียบร้อยแล้ว`);
    }
  }

  function bindEvents() {
    $('q').addEventListener('input', render);

    $('subject').addEventListener('change', () => {
      updateStandardOptions();
      render();
    });

    $('grade').addEventListener('change', render);
    $('standard').addEventListener('change', render);
    $('groupBy').addEventListener('change', render);

    document.querySelectorAll('.seg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.seg button').forEach((b) => b.classList.remove('on'));
        btn.classList.add('on');
        activeType = btn.dataset.type || '';
        render();
      });
    });

    $('resetBtn').addEventListener('click', () => {
      $('q').value = '';
      $('subject').value = '';
      $('grade').value = '';
      updateStandardOptions();
      $('standard').value = '';
      $('groupBy').value = 'standard';
      activeType = '';
      document.querySelectorAll('.seg button').forEach((b) => {
        b.classList.toggle('on', b.dataset.type === '');
      });
      render();
      showToast('ล้างตัวกรองแล้ว (ยังคงรายการที่เลือกไว้)');
    });

    $('selVisible').addEventListener('click', () => {
      if (!visibleData.length) return;
      const allVisSelected = visibleData.every((d) => selectedIds.has(d.id));
      if (allVisSelected) {
        visibleData.forEach((d) => selectedIds.delete(d.id));
      } else {
        visibleData.forEach((d) => selectedIds.add(d.id));
      }
      saveSelection();
      render();
    });

    $('showSel').addEventListener('click', openSelectionDrawer);

    $('csvVisible').addEventListener('click', () => {
      exportCsv(visibleData, 'ตัวชี้วัด_ที่แสดง.csv');
    });

    $('results').addEventListener('change', (e) => {
      const checkId = e.target.dataset.check;
      if (!checkId) return;
      if (e.target.checked) selectedIds.add(checkId);
      else selectedIds.delete(checkId);
      saveSelection();
      const card = e.target.closest('.item');
      if (card) card.classList.toggle('is-selected', e.target.checked);
      updateStatsAndSelectionBar();
    });

    $('results').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pathway]');
      if (!btn) return;
      openPathwayDrawer(btn.dataset.pathway);
    });

    $('drawerBody').addEventListener('change', (e) => {
      const id = e.target.dataset.drawerCheck;
      if (!id) return;
      if (e.target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      saveSelection();
      render();
    });

    $('drawerBody').addEventListener('click', (e) => {
      const chainBtn = e.target.closest('[data-select-chain]');
      if (chainBtn) {
        const target = allData.find((d) => d.id === chainBtn.dataset.selectChain);
        if (target) {
          allData
            .filter(
              (d) =>
                d.subject === target.subject &&
                d.grade === target.grade &&
                d.strand === target.strand &&
                d.group === target.group
            )
            .forEach((d) => selectedIds.add(d.id));
          saveSelection();
          render();
          openPathwayDrawer(target.id);
          showToast('เพิ่มตัวชี้วัดทั้งกลุ่มเข้าสู่รายการที่เลือกแล้ว');
        }
        return;
      }

      const removeBtn = e.target.closest('[data-remove-sel]');
      if (removeBtn) {
        selectedIds.delete(removeBtn.dataset.removeSel);
        saveSelection();
        render();
        openSelectionDrawer();
        return;
      }

      if (e.target.id === 'btnExportSelCsv') {
        exportCsv(
          sortItems(allData.filter((d) => selectedIds.has(d.id))),
          'ตัวชี้วัด_ที่เลือก.csv'
        );
      } else if (e.target.id === 'btnCopySel') {
        copySelectionText(sortItems(allData.filter((d) => selectedIds.has(d.id))));
      } else if (e.target.id === 'btnPrintSel') {
        window.print();
      } else if (e.target.id === 'btnClearSel') {
        selectedIds.clear();
        saveSelection();
        render();
        openSelectionDrawer();
        showToast('ล้างรายการที่เลือกทั้งหมดแล้ว');
      }
    });

    $('closeDrawer').addEventListener('click', closeDrawer);
    $('backdrop').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && $('drawer').classList.contains('open')) {
        closeDrawer();
      }
    });
  }

  async function loadData() {
    if (cfg.sheetCsvUrl) {
      try {
        const res = await fetch(cfg.sheetCsvUrl);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const text = await res.text();
        const parsed = parseCsv(text);
        if (parsed.length) {
          allData = parsed;
          $('source').textContent = `ข้อมูลจาก Google Sheet ณ ${formatThaiDateTime(new Date())}`;
          return;
        }
      } catch (err) {
        console.warn('ไม่สามารถโหลด Google Sheet ได้ ใช้ข้อมูล Mock Up แทน:', err);
      }
    }

    allData = Array.isArray(window.MOCK_INDICATORS) ? window.MOCK_INDICATORS : [];
    $('source').textContent = `ข้อมูลตัวอย่าง (Mock Up) จำนวน ${allData.length} ตัวชี้วัด • ณ ${formatThaiDateTime(new Date())}`;
  }

  async function init() {
    applyBranding();
    loadSavedSelection();
    bindEvents();
    await loadData();
    populateBaseFilters();
    render();
  }

  init();
})();
