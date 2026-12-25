/* ============================================================
   游资动向 · 题材轮动矩阵
   热力矩阵：行=题材，列=近12交易日（红涨绿跌）
   节奏卡：连调天数 vs 自身60日主升间隔均值 → 轮动窗口
   状态机：主升中 / 分歧 / 调整第N天 / 轮动窗口 / 回流首日
   复盘时间轴：逐日涨幅 + 领涨股（来自本地涨停快照）
   数据源：板块日K（90.BKxxxx）+ 本地每日快照
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;

    var API_KLINE = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
    var API_CONCEPT = 'https://push2.eastmoney.com/api/qt/clist/get';
    var LS_ROTK = 'yz_rotk_';
    var LS_PIN = 'yz_rot_pin';
    var LS_RANK = 'yz_rot_rank_';
    var LS_MODE = 'yz_rot_mode';
    var DISPLAY_DAYS = 12;

    var state = { themes: [], loading: false, error: '', updatedAt: '', expanded: {}, progress: '', mode: T.readJSON(LS_MODE, 'concept') || 'concept' };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }

    /* ---------- 快照工具 ---------- */
    function allSnaps() {
        var out = {};
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(T.LS_SNAP) === 0) {
                    var d = k.slice(T.LS_SNAP.length);
                    var v = T.readJSON(k, null);
                    if (v) out[d] = v;
                }
            }
        } catch (e) {}
        return out;
    }
    function latestSnap(snaps) {
        var keys = Object.keys(snaps).sort();
        return keys.length ? { date: keys[keys.length - 1], data: snaps[keys[keys.length - 1]] } : null;
    }
    function conceptCount(snap, name, stockMap) {
        if (!snap || !snap.zt) return 0;
        var n = 0;
        snap.zt.forEach(function (s) {
            var cs = stockMap[String(s.code)] || [];
            if (cs.indexOf(name) >= 0) n++;
        });
        return n;
    }
    function conceptNet(snap, name, stockMap) {
        if (!snap || !snap.lhb) return 0;
        var net = 0;
        snap.lhb.forEach(function (s) {
            var cs = stockMap[String(s.code)] || [];
            if (cs.indexOf(name) >= 0) net += Number(s.net) || 0;
        });
        return net;
    }
    function conceptLeader(snap, name, stockMap) {
        if (!snap || !snap.zt) return '';
        var best = null;
        snap.zt.forEach(function (s) {
            var cs = stockMap[String(s.code)] || [];
            if (cs.indexOf(name) >= 0) {
                if (!best || (s.lbc || 1) > (best.lbc || 1)) best = s;
            }
        });
        return best ? best.name : '';
    }

    /* ---------- 东财板块排行（热门概念 / 行业，涨幅榜 + 主力净额榜） ---------- */
    function fetchRank(fs, fid, pz) {
        var url = API_CONCEPT + '?pn=1&pz=' + pz + '&po=1&np=1&fltt=2&invt=2&fid=' + fid + '&fs=' + fs + '&fields=f12,f14,f3,f62&_=' + Date.now();
        return T.fetchJSON(url, 9000, 2).then(function (j) {
            var d = j && j.data && j.data.diff;
            var arr = d ? (Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; })) : [];
            return arr.filter(function (x) { return x && x.f12; }).map(function (x) {
                return { bk: x.f12, name: x.f14, pct: +x.f3 || 0, net: +x.f62 || 0 };
            });
        }).catch(function () { return []; });
    }
    function loadBoardRank(force) {
        var key = LS_RANK + T.todayKey();
        if (!force) { var c = T.readJSON(key, null); if (c && c.cc) return Promise.resolve(c); }
        return Promise.all([
            fetchRank('m:90+t:3', 'f3', 40),   // 概念涨幅榜
            fetchRank('m:90+t:3', 'f62', 40),  // 概念主力净额榜
            fetchRank('m:90+t:2', 'f3', 30),   // 行业涨幅榜
            fetchRank('m:90+t:2', 'f62', 30)   // 行业主力净额榜
        ]).then(function (r) {
            var rank = { cc: r[0], cn: r[1], ic: r[2], inn: r[3] };
            T.writeJSON(key, rank);
            return rank;
        });
    }

    /* ---------- 候选题材：以东财排行 gated，剔除统计/风格板块 ---------- */
    function pickThemes(meta, snaps, stockMap, rank, mode) {
        var pin = T.readJSON(LS_PIN, []) || [];
        var latest = latestSnap(snaps);
        var lists = (mode === 'industry') ? [rank.ic, rank.inn] : [rank.cc, rank.cn];
        var cand = {}, score = {};
        lists.forEach(function (list) {
            (list || []).forEach(function (x, idx) {
                if (!x || !x.name || T.isNoise(x.name)) return;
                if (!cand[x.name]) cand[x.name] = { bk: x.bk };
                score[x.name] = (score[x.name] || 0) + (list.length - idx);  // 排名越前权重越高
            });
        });
        /* 涨停快照加权（概念模式）：捕捉前期活跃、当前正在调整的题材 */
        if (latest && mode !== 'industry') {
            var cnt = {};
            (latest.data.zt || []).forEach(function (s) {
                (stockMap[String(s.code)] || []).forEach(function (n) { cnt[n] = (cnt[n] || 0) + 1; });
            });
            Object.keys(cnt).forEach(function (n) {
                if (T.isNoise(n)) return;
                if (!cand[n]) {
                    var bk = meta.rev && meta.rev[n];
                    if (!bk) return;
                    cand[n] = { bk: bk };
                }
                score[n] = (score[n] || 0) + cnt[n] * 3;
            });
        }
        var names = Object.keys(cand);
        names.sort(function (a, b) { return (score[b] || 0) - (score[a] || 0); });
        var cap = (mode === 'industry') ? 12 : 16;
        var picked = [], pickedNames = [];
        pin.forEach(function (n) {
            if (pickedNames.indexOf(n) >= 0) return;
            var bk = (cand[n] && cand[n].bk) || (meta.rev && meta.rev[n]);
            if (bk) { picked.push({ name: n, bk: bk, pinned: true }); pickedNames.push(n); }
        });
        names.forEach(function (n) {
            if (picked.length < cap && pickedNames.indexOf(n) < 0) { picked.push({ name: n, bk: cand[n].bk, pinned: false }); pickedNames.push(n); }
        });
        return picked;
    }

    /* ---------- 板块K线 ---------- */
    function fetchSectorKline(bk) {
        var url = API_KLINE + '?secid=90.' + bk + '&klt=101&fqt=1&lmt=80&end=20500101' +
            '&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&_=' + Date.now();
        return T.fetchJSON(url, 12000).then(function (j) {
            var d = j && j.data;
            if (!d || !d.klines) return null;
            return d.klines.map(function (line) {
                var a = line.split(',');
                return { date: a[0], close: +a[2], pct: +a[8] };
            });
        }).catch(function () { return null; });
    }

    function analyze(bars) {
        var n = bars.length;
        var last = bars[n - 1];
        var todayPct = last.pct;
        /*  trailing 连阴（含今日） */
        var consecNeg = 0;
        for (var i = n - 1; i >= 0 && bars[i].pct < 0; i--) consecNeg++;
        /* 截至昨日的连阴 */
        var negBefore = 0;
        for (var j = n - 2; j >= 0 && bars[j].pct < 0; j--) negBefore++;
        /* 主升日间隔（近60根，pct>=2） */
        var win = bars.slice(Math.max(0, n - 60));
        var mainIdx = [];
        win.forEach(function (b, k) { if (b.pct >= 2) mainIdx.push(k); });
        var gaps = [];
        for (var k = 1; k < mainIdx.length; k++) gaps.push(mainIdx[k] - mainIdx[k - 1]);
        var avgInterval = gaps.length ? gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length : 5;
        var threshold = Math.max(2, Math.round(avgInterval * 0.8));
        var st, cls;
        if (todayPct >= 2) { st = '主升中'; cls = 'rot-s-up'; }
        else if (todayPct > 0 && negBefore >= 2) { st = '回流首日'; cls = 'rot-s-back'; }
        else if (consecNeg >= threshold) { st = '轮动窗口'; cls = 'rot-s-window'; }
        else if (consecNeg === 0) { st = '分歧'; cls = 'rot-s-mid'; }
        else { st = '调整第' + consecNeg + '天'; cls = 'rot-s-adj'; }
        return {
            todayPct: todayPct, consecNeg: consecNeg, negBefore: negBefore,
            avgInterval: avgInterval, threshold: threshold, state: st, stateCls: cls,
            last12: bars.slice(-DISPLAY_DAYS), bars: bars
        };
    }

    /* ---------- 加载 ---------- */
    function load(force, onProgress) {
        state.loading = true; state.error = '';
        var snaps = allSnaps();
        var stockMap = T.readJSON('yz_stock_concept_v2', {}) || {};
        var today = T.todayKey();
        var snapToday = snaps[today] || null;
        var snapDates = Object.keys(snaps).sort();
        var yestDate = null;
        for (var i = snapDates.length - 1; i >= 0; i--) { if (snapDates[i] < today) { yestDate = snapDates[i]; break; } }
        var snapYest = yestDate ? snaps[yestDate] : null;

        return Promise.all([T.loadConceptMeta(), loadBoardRank(force)]).then(function (res) {
            var meta = res[0], rank = res[1];
            var themes = pickThemes(meta, snaps, stockMap, rank, state.mode);
            if (!themes.length) throw new Error('暂无可分析的题材（板块排行接口为空）');
            var cacheKey = LS_ROTK + today;
            var cache = force ? null : T.readJSON(cacheKey, null);
            var kmap = (cache && cache.kmap) || {};
            var todo = themes.filter(function (t) { return !kmap[t.bk]; });
            state.progress = '拉取 ' + todo.length + ' 个题材K线…'; if (onProgress) onProgress();
            return T.eachLimit(todo, 4, function (t) {
                return fetchSectorKline(t.bk).then(function (bars) { if (bars && bars.length) kmap[t.bk] = bars; });
            }).then(function () {
                T.writeJSON(cacheKey, { kmap: kmap });
                var result = [];
                themes.forEach(function (t) {
                    var bars = kmap[t.bk];
                    if (!bars || bars.length < 5) return;
                    var a = analyze(bars);
                    a.name = t.name; a.bk = t.bk; a.pinned = t.pinned;
                    a.todayCount = conceptCount(snapToday, t.name, stockMap);
                    a.yestCount = conceptCount(snapYest, t.name, stockMap);
                    a.todayNet = conceptNet(snapToday, t.name, stockMap);
                    a.snaps = snaps; a.stockMap = stockMap;
                    result.push(a);
                });
                /*  pinned 优先，其余按轮动窗口/连调天数排序 */
                result.sort(function (x, y) {
                    if (x.pinned !== y.pinned) return x.pinned ? -1 : 1;
                    var wx = x.state === '轮动窗口' ? 1 : 0, wy = y.state === '轮动窗口' ? 1 : 0;
                    if (wx !== wy) return wy - wx;
                    return y.consecNeg - x.consecNeg;
                });
                state.themes = result;
                state.updatedAt = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
                state.loading = false; state.progress = '';
            });
        }).catch(function (e) {
            state.loading = false; state.progress = '';
            state.error = '轮动分析失败：' + (e && e.message ? e.message : '网络异常');
            throw e;
        });
    }

    /* ---------- 渲染 ---------- */
    function heatColor(pct) {
        var a = Math.min(1, Math.abs(pct) / 4);
        if (pct > 0) return 'rgba(239,83,80,' + (0.18 + a * 0.72).toFixed(2) + ')';
        if (pct < 0) return 'rgba(38,166,154,' + (0.18 + a * 0.72).toFixed(2) + ')';
        return 'rgba(120,120,120,0.15)';
    }

    function render(root) {
        root.innerHTML = '';
        var head = el('div', 'rot-head');
        head.innerHTML = '<div class="rot-title">题材轮动矩阵 <span class="rot-count">' + state.themes.length + ' 题材</span></div>' +
            '<div class="rot-sub">' + (state.updatedAt ? state.updatedAt + ' 更新 · ' : '') +
            '来源：东财' + (state.mode === 'industry' ? '行业' : '概念') + '排行(涨幅+主力净额) · 红涨绿跌 · 点题材看节奏</div>';
        root.appendChild(head);

        var src = el('div', 'rot-src');
        [['concept', '概念排行'], ['industry', '行业排行']].forEach(function (m) {
            var b = el('div', 'rot-src-btn' + (state.mode === m[0] ? ' on' : ''), m[1]);
            b.onclick = function () {
                if (state.mode === m[0] || state.loading) return;
                state.mode = m[0]; T.writeJSON(LS_MODE, m[0]);
                state.themes = []; state.expanded = {};
                window.__renderRotation(root, true);
            };
            src.appendChild(b);
        });
        root.appendChild(src);

        var msg = el('div', 'rot-msg');
        root.appendChild(msg);
        if (state.loading) { msg.innerHTML = '<span class="tp-hint">' + (state.progress || '分析中…') + '</span>'; return; }
        if (state.error) { msg.innerHTML = '<span class="tp-hint err">' + state.error + '（点右上刷新重试）</span>'; return; }
        if (!state.themes.length) { msg.innerHTML = '<span class="tp-hint">暂无题材数据</span>'; return; }
        msg.style.display = 'none';

        /* 矩阵 */
        var scroll = el('div', 'rot-scroll');
        var table = el('table', 'rot-matrix');
        var dates = state.themes[0].last12.map(function (b) { return b.date.slice(5); });
        var thead = '<tr><th class="rot-namecol">题材</th>';
        dates.forEach(function (d) { thead += '<th>' + d + '</th>'; });
        thead += '</tr>';
        var tbody = '';
        state.themes.forEach(function (t, idx) {
            tbody += '<tr data-idx="' + idx + '"><td class="rot-namecol"><span class="rot-dot ' + t.stateCls + '"></span>' +
                (t.pinned ? '★' : '') + t.name + '</td>';
            t.last12.forEach(function (b) {
                tbody += '<td style="background:' + heatColor(b.pct) + '">' + (b.pct > 0 ? '+' : '') + b.pct.toFixed(1) + '</td>';
            });
            tbody += '</tr>';
        });
        table.innerHTML = '<thead>' + thead + '</thead><tbody>' + tbody + '</tbody>';
        scroll.appendChild(table);
        root.appendChild(scroll);

        var legend = el('div', 'rot-legend');
        legend.innerHTML = '<span class="rot-dot rot-s-up"></span>主升中 <span class="rot-dot rot-s-mid"></span>分歧 ' +
            '<span class="rot-dot rot-s-adj"></span>调整 <span class="rot-dot rot-s-window"></span>轮动窗口 ' +
            '<span class="rot-dot rot-s-back"></span>回流首日';
        root.appendChild(legend);

        var detail = el('div', 'rot-detail');
        detail.id = 'rotDetail';
        root.appendChild(detail);

        /* 行点击 */
        var rows = table.querySelectorAll('tbody tr');
        for (var i = 0; i < rows.length; i++) {
            (function (tr) {
                tr.onclick = function () {
                    var idx = +tr.getAttribute('data-idx');
                    var t = state.themes[idx];
                    if (state.expanded[t.name]) { state.expanded[t.name] = false; detail.innerHTML = ''; tr.classList.remove('on'); }
                    else {
                        state.expanded = {}; state.expanded[t.name] = true;
                        for (var j = 0; j < rows.length; j++) rows[j].classList.remove('on');
                        tr.classList.add('on');
                        renderDetail(detail, t);
                    }
                };
            })(rows[i]);
        }
        /* 默认展开第一个 */
        if (state.themes.length) {
            state.expanded[state.themes[0].name] = true;
            rows[0].classList.add('on');
            renderDetail(detail, state.themes[0]);
        }
    }

    function renderDetail(detail, t) {
        detail.innerHTML = '';
        var card = el('div', 'rot-card');
        var back = t.state === '回流首日';
        var yang = t.todayPct > 0;
        var ztUp = t.todayCount > t.yestCount;
        var netPos = t.todayNet > 0;
        function chip(ok, txt) { return '<span class="rot-chip ' + (ok ? 'ok' : 'no') + '">' + (ok ? '✓' : '✗') + ' ' + txt + '</span>'; }
        card.innerHTML =
            '<div class="rot-card-h"><b>' + t.name + '</b><span class="rot-badge ' + t.stateCls + '">' + t.state + '</span>' +
            '<span class="rot-pin' + (t.pinned ? ' on' : '') + '">' + (t.pinned ? '★已关注' : '☆关注') + '</span></div>' +
            '<div class="rot-card-r">今日 <span class="' + T.signClass(t.todayPct) + '">' + T.fmtPct(t.todayPct) + '</span>' +
            ' · 连调 <b>' + t.consecNeg + '</b> 天 · 主升间隔均值 <b>' + t.avgInterval.toFixed(1) + '</b> 天 · 轮动阈值 <b>' + t.threshold + '</b> 天</div>' +
            '<div class="rot-card-r">涨停 今 <b>' + t.todayCount + '</b> 家 / 昨 ' + t.yestCount + ' 家 · 龙虎榜净额 <span class="' + T.signClass(t.todayNet) + '">' + T.fmtMoney(t.todayNet) + '</span></div>' +
            ((back || t.state === '轮动窗口') ? '<div class="rot-card-r rot-confirm">回流确认：' + chip(yang, '阳线') + chip(ztUp, '涨停回升') + chip(netPos, '净额转正') + '</div>' : '') +
            '<div class="rot-note">' + explain(t) + '</div>';
        card.querySelector('.rot-pin').onclick = function () { togglePin(t.name); };
        detail.appendChild(card);

        /* 时间轴 */
        var tl = el('div', 'rot-timeline');
        tl.innerHTML = '<div class="rot-tl-title">近10日复盘（领涨股来自本地涨停快照，无快照日记 —）</div>';
        var bars = t.bars.slice(-10);
        bars.forEach(function (b) {
            var snap = t.snaps[b.date];
            var leader = conceptLeader(snap, t.name, t.stockMap);
            var row = el('div', 'rot-tl-row');
            var w = Math.min(100, Math.abs(b.pct) * 18);
            row.innerHTML = '<span class="rot-tl-d">' + b.date.slice(5) + '</span>' +
                '<span class="rot-tl-bar"><i class="' + (b.pct >= 0 ? 'up' : 'down') + '" style="width:' + w + '%"></i></span>' +
                '<span class="rot-tl-p ' + T.signClass(b.pct) + '">' + T.fmtPct(b.pct) + '</span>' +
                '<span class="rot-tl-l">' + (leader || '—') + '</span>';
            tl.appendChild(row);
        });
        detail.appendChild(tl);
    }

    function explain(t) {
        if (t.state === '主升中') return '今日大涨≥2%，资金正在主攻，注意是否高潮次日分歧。';
        if (t.state === '回流首日') return '调整后今日收阳，若三重确认齐全可视为资金回流起点。';
        if (t.state === '轮动窗口') return '连调天数已达自身主升间隔的八成，按历史节奏接近轮动回流窗口，重点盯回流信号。';
        if (t.state === '分歧') return '今日小幅收红但未达主升强度，多空分歧，观察方向选择。';
        return '调整第' + t.consecNeg + '天，距轮动阈值还差 ' + Math.max(0, t.threshold - t.consecNeg) + ' 天，未到窗口先观望。';
    }

    function togglePin(name) {
        var pin = T.readJSON(LS_PIN, []) || [];
        var i = pin.indexOf(name);
        if (i >= 0) pin.splice(i, 1); else pin.push(name);
        T.writeJSON(LS_PIN, pin);
        var t = null;
        state.themes.forEach(function (x) { if (x.name === name) t = x; });
        if (t) t.pinned = pin.indexOf(name) >= 0;
        var detail = document.getElementById('rotDetail');
        if (detail && t) renderDetail(detail, t);
    }

    window.__renderRotation = function (container, force) {
        if (!container) return;
        render(container);
        if (state.loading) return;
        if (force || !state.themes.length) {
            state.loading = true; render(container);
            load(force, function () { render(container); }).then(function () { render(container); }, function () { render(container); });
        }
    };
})();