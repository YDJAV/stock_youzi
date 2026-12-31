/* ============================================================
   复盘助手 · 情绪近15/30日走势图（涨跌停家数 + 上涨家数）
   数据全部来自真实历史，不依赖 App 是否打开过：
     1) 静态基线 pulse-history.json：同花顺全市场日 K 算出的上涨/下跌家数
        + 同花顺历史涨跌停池的官方涨停/跌停家数（仓库随网页发布）
     2) 运行时增量：同花顺 daily-k-10d Parquet（近10交易日全市场日K，
        浏览器端解析）+ 历史涨跌停池，补齐基线之后的新交易日
   仅作复盘参考，不构成投资建议
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var THS = window.__YZ_THS__;
    if (!T || !THS) return;

    var LS_CACHE = 'yz_pulse_hist_v2';
    var BASE_FILE = 'pulse-history.json';
    var PQ_LIB = 'hyparquet.min.js';
    var BASE = 'https://fuyao.aicubes.cn';

    var state = {
        days: [],          /* [{date, up, down, zt, dt}] 升序 */
        generated: '',     /* 静态基线覆盖到的最后日期 */
        span: 15,          /* 15 / 30 */
        sel: '',           /* 选中的日期 */
        loading: false,
        refreshed: false,
        refreshedAt: 0,
        note: '',
        root: null
    };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
    function md(date) { return String(date || '').slice(5); }
    function isIce(r) { return (r.up != null && r.up < 1000) || (r.dt != null && r.dt >= 30 && r.dt > (r.zt || 0) * 1.5); }
    function isPeak(r) { return (r.up != null && r.up > 4000) || ((r.zt || 0) >= 80 && (r.dt || 0) <= 10); }

    function merge(list) {
        var map = {};
        state.days.forEach(function (r) { if (r && r.date) map[r.date] = r; });
        (list || []).forEach(function (r) {
            if (!r || !r.date) return;
            var old = map[r.date] || {};
            map[r.date] = {
                date: r.date,
                up: r.up != null ? r.up : old.up,
                down: r.down != null ? r.down : old.down,
                zt: r.zt != null ? r.zt : old.zt,
                dt: r.dt != null ? r.dt : old.dt
            };
        });
        state.days = Object.keys(map).sort().map(function (k) { return map[k]; }).slice(-70);
    }

    function save() {
        try { T.writeJSON(LS_CACHE, { at: Date.now(), generated: state.generated, days: state.days.slice(-60) }); } catch (e) {}
    }

    function loadCache() {
        var c = T.readJSON(LS_CACHE, null);
        if (c && c.days && c.days.length) {
            merge(c.days);
            if (c.generated) state.generated = c.generated;
        }
    }

    function loadBase() {
        return fetch(BASE_FILE + '?t=' + encodeURIComponent(String(state.generated || '0')), { cache: 'no-store', credentials: 'omit' })
            .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(function (j) {
                if (j && j.days && j.days.length) {
                    merge(j.days);
                    if (j.generated) state.generated = j.generated;
                    save();
                }
            }).catch(function () {});
    }

    function loadPqLib() {
        if (window.ThsParquet && window.ThsParquet.read) return Promise.resolve();
        return new Promise(function (resolve, reject) {
            var s = document.createElement('script');
            s.src = PQ_LIB;
            s.onload = function () { (window.ThsParquet && window.ThsParquet.read) ? resolve() : reject(new Error('解析库未就绪')); };
            s.onerror = function () { reject(new Error('解析库加载失败')); };
            document.head.appendChild(s);
        });
    }

    /* 近10交易日全市场日K Parquet → 每日上涨/下跌家数（与前一交易日收盘价比） */
    function refreshBreadth() {
        return THS.get('/api/dump/market-dumps/daily-k-10d/download-url', 20000, 0)
            .then(function (d) {
                var url = d && (d.presigned_url || d.presignedUrl || d.url);
                if (!url) throw new Error('无下载地址');
                return loadPqLib().then(function () {
                    return fetch(url, { cache: 'no-store', credentials: 'omit' });
                }).then(function (r) {
                    if (!r.ok) throw new Error('下载 HTTP ' + r.status);
                    return r.arrayBuffer();
                }).then(function (buf) {
                    return window.ThsParquet.read(buf, ['thscode', 'date_ms', 'close_price']);
                }).then(function (rows) {
                    var by = {};
                    rows.forEach(function (row) {
                        var ms = Number(row.date_ms), c = Number(row.close_price);
                        if (!ms || !isFinite(c) || !row.thscode) return;
                        var day = THS.msToDate(ms);
                        if (!by[day]) by[day] = {};
                        by[day][row.thscode] = c;
                    });
                    var days = Object.keys(by).sort(), out = [];
                    for (var i = 1; i < days.length; i++) {
                        var cur = by[days[i]], prev = by[days[i - 1]], up = 0, down = 0;
                        Object.keys(cur).forEach(function (code) {
                            var pc = prev[code];
                            if (!pc) return;
                            var pct = (cur[code] / pc - 1) * 100;
                            if (pct > 0.001) up++;
                            else if (pct < -0.001) down++;
                        });
                        if (up + down > 1000) out.push({ date: days[i], up: up, down: down });
                    }
                    if (!out.length) throw new Error('解析结果为空');
                    return out;
                });
            });
    }

    /* 官方历史涨跌停池总数（只需补基线之后或缺失的交易日） */
    function refreshPools(dates) {
        if (!dates.length) return Promise.resolve([]);
        /* T.eachLimit 不收集 worker 返回值，需自行累积结果 */
        var out = [];
        return T.eachLimit(dates, 2, function (day) {
            var ms = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) - 8 * 3600000;
            return Promise.all([
                THS.get('/api/a-share/special-data/limit-up-pool?date_ms=' + ms + '&page=1&size=1', 15000, 0).then(function (d) { return (d && d.pagination && d.pagination.total); }).catch(function () { return null; }),
                THS.get('/api/a-share/special-data/limit-down-pool?date_ms=' + ms + '&page=1&size=1', 15000, 0).then(function (d) { return (d && d.pagination && d.pagination.total); }).catch(function () { return null; })
            ]).then(function (r) {
                if (r[0] != null || r[1] != null) out.push({ date: day, zt: r[0], dt: r[1] });
            });
        }).then(function () { return out; });
    }

    /* 最近交易日清单（日历接口失败时退回最近4个自然日兜底） */
    function recentCalendar() {
        return THS.get('/api/a-share/calendar/trading-days', 12000, 0).then(function (d) {
            var days = ((d && d.item) || []).map(function (x) {
                var s = String(x && x.date || '');
                if (/^\d{8}$/.test(s)) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
                if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
                return x && x.date_ms ? THS.msToDate(x.date_ms) : '';
            }).filter(function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }).sort();
            return days.length ? days.slice(-20) : [];
        }).catch(function () { return []; });
    }

    function refresh() {
        if (state.loading || !THS.has()) return;
        /* 最近2个交易日若缺少涨跌停数则不受刷新冷却限制，保证盘后能补上 */
        var tail = state.days.slice(-2);
        var tailMissing = tail.length && tail.some(function (r) { return r.zt == null || r.dt == null; });
        if (state.refreshed && !tailMissing && Date.now() - state.refreshedAt < 300000) return;
        state.loading = true;
        state.note = '正在核对近期历史数据…';
        paint();
        Promise.all([
            refreshBreadth().catch(function (e) { return { err: e }; }),
            recentCalendar()
        ]).then(function (res) {
            var breadth = Array.isArray(res[0]) ? res[0] : null;
            if (breadth) merge(breadth);
            /* 候选日期 = 交易日历 + 现有数据日期 + 最近4个自然日（防日历未覆盖今天） */
            var pool = {};
            (res[1] || []).concat(state.days.map(function (r) { return r.date; })).forEach(function (d) { if (d) pool[d] = 1; });
            for (var i = 0; i < 4; i++) {
                pool[new Date(Date.now() + 8 * 3600000 - i * 86400000).toISOString().slice(0, 10)] = 1;
            }
            var recent = Object.keys(pool).sort().slice(-20);
            var need = recent.filter(function (day) {
                var r = null;
                state.days.forEach(function (x) { if (x.date === day) r = x; });
                return !r || r.zt == null || r.dt == null || (state.generated && day > state.generated);
            });
            return refreshPools(need).then(function (list) {
                /* 非交易日（节假日/周末）接口可能返回0，忽略以免画出0值空柱 */
                merge((list || []).filter(function (x) { return (x.zt || 0) > 0 || (x.dt || 0) > 0; }));
                state.note = breadth ? '' : '线上日K未能更新，已显示仓库历史基线';
                state.refreshed = true;
                state.refreshedAt = Date.now();
                state.loading = false;
                save();
                paint();
            });
        }, function () {
            state.note = '线上历史数据暂不可用，已显示仓库历史基线';
            state.loading = false;
            state.refreshed = true;
            state.refreshedAt = Date.now();
            paint();
        });
    }

    /* ---------- SVG 图表 ---------- */
    function chartLimits(data) {
        var mx = 40;
        data.forEach(function (r) {
            mx = Math.max(mx, r.zt || 0, r.dt || 0);
        });
        return Math.ceil(mx / 20) * 20;
    }

    function renderBarChart(data, today) {
        var W = 360, H = 146, L = 26, R = 8, top = 18, zero = 88, bot = 20;
        var maxV = chartLimits(data), n = data.length;
        var step = (W - L - R) / Math.max(1, n), bw = Math.max(4, Math.min(11, step * 0.6));
        var s = '<svg class="pt-svg" viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg">';
        s += '<defs><linearGradient id="ptRed" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ef5350"/><stop offset="1" stop-color="#8e2424"/></linearGradient>' +
             '<linearGradient id="ptGrn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26a69a"/><stop offset="1" stop-color="#155e57"/></linearGradient></defs>';
        /* 网格 */
        [0.5, 1].forEach(function (f) {
            var y = zero - 56 * f;
            s += '<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R) + '" y2="' + y.toFixed(1) + '" stroke="#222" stroke-width="0.7" stroke-dasharray="2 3"/>';
            s += '<text x="' + (L - 4) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="8" fill="#666">' + Math.round(maxV * f) + '</text>';
        });
        s += '<line x1="' + L + '" y1="' + zero + '" x2="' + (W - R) + '" y2="' + zero + '" stroke="#3b3b3b" stroke-width="0.9"/>';
        s += '<text x="' + (L - 4) + '" y="' + (zero + 3) + '" text-anchor="end" font-size="8" fill="#777">0</text>';
        s += '<line x1="' + L + '" y1="' + (zero + 44) + '" x2="' + (W - R) + '" y2="' + (zero + 44) + '" stroke="#1e3d39" stroke-width="0.7" stroke-dasharray="2 3"/>';
        var maxZt = null, maxZtV = -1;
        data.forEach(function (r) { if ((r.zt || 0) > maxZtV) { maxZtV = r.zt || 0; maxZt = r.date; } });
        data.forEach(function (r, i) {
            var x = L + step * i + (step - bw) / 2;
            var zt = r.zt || 0, dt = r.dt || 0;
            var hz = Math.min(56, zt / maxV * 56), hd = Math.min(44, dt / maxV * 44);
            var sel = state.sel === r.date, isT = r.date === today;
            if (sel || isT) s += '<rect class="pt-col" x="' + (L + step * i).toFixed(1) + '" y="10" width="' + step.toFixed(1) + '" height="' + (H - bot - 10) + '" fill="' + (isT ? '#ffb74d' : '#5a4a20') + '" opacity="' + (isT ? '0.09' : '0.14') + '" data-date="' + r.date + '"/>';
            if (hz > 0) s += '<rect x="' + x.toFixed(1) + '" y="' + (zero - hz).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hz.toFixed(1) + '" rx="1" fill="url(#ptRed)" opacity="' + (sel || isT ? '1' : '0.85') + '" data-date="' + r.date + '"/>';
            if (hd > 0) s += '<rect x="' + x.toFixed(1) + '" y="' + zero + '" width="' + bw.toFixed(1) + '" height="' + hd.toFixed(1) + '" rx="1" fill="url(#ptGrn)" opacity="' + (sel || isT ? '1' : '0.85') + '" data-date="' + r.date + '"/>';
            if (isT && zt) s += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (zero - hz - 3).toFixed(1) + '" text-anchor="middle" font-size="8.5" font-weight="bold" fill="#ffb74d" data-date="' + r.date + '">' + zt + '</text>';
            else if (r.date === maxZt && zt >= 20) s += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (zero - hz - 3).toFixed(1) + '" text-anchor="middle" font-size="8" fill="#ef5350" data-date="' + r.date + '">' + zt + '</text>';
            if (isT && dt) s += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (zero + hd + 9).toFixed(1) + '" text-anchor="middle" font-size="8" fill="#26a69a" data-date="' + r.date + '">' + dt + '</text>';
            if (i === n - 1 || (i % (n <= 15 ? 2 : 4) === 0 && i < n - 2)) {
                s += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle" font-size="8" fill="' + (isT ? '#ffb74d' : '#6c6c6c') + '" data-date="' + r.date + '">' + md(r.date) + '</text>';
            }
        });
        s += '<text x="' + (L + 2) + '" y="12" font-size="8" fill="#ef5350">■ 涨停</text>';
        s += '<text x="' + (L + 42) + '" y="12" font-size="8" fill="#26a69a">■ 跌停</text>';
        s += '</svg>';
        return s;
    }

    function renderUpChart(data, today) {
        var W = 360, H = 146, L = 26, R = 8, top = 18, bot = 20;
        var yMax = 5600, plotH = H - top - bot, n = data.length;
        var step = (W - L - R) / Math.max(1, n);
        function y(v) { return top + plotH - Math.max(0, Math.min(1, (v || 0) / yMax)) * plotH; }
        function x(i) { return L + step * i + step / 2; }
        var s = '<svg class="pt-svg" viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg">';
        s += '<defs><linearGradient id="ptArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb74d" stop-opacity="0.34"/><stop offset="1" stop-color="#ffb74d" stop-opacity="0.01"/></linearGradient></defs>';
        /* 参考线：1000 冰点带 / 2700 多空平衡 / 4000 高潮带 */
        [[1000, '#4dd0e1', '冰点 1000'], [2700, '#555', '平衡 2700'], [4000, '#ef5350', '高潮 4000']].forEach(function (g) {
            var gy = y(g[0]);
            s += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="' + g[1] + '" stroke-width="0.7" stroke-dasharray="3 3" opacity="0.65"/>';
            s += '<rect x="' + (L + 1) + '" y="' + (gy - 10).toFixed(1) + '" width="44" height="10" rx="2" fill="#101010" opacity="0.88"/>';
            s += '<text x="' + (L + 3) + '" y="' + (gy - 2).toFixed(1) + '" text-anchor="start" font-size="7.5" fill="' + g[1] + '" opacity="0.95">' + g[2] + '</text>';
        });
        var pts = [], area = '';
        data.forEach(function (r, i) {
            if (r.up == null) return;
            pts.push([x(i), y(r.up), r]);
        });
        if (pts.length) {
            area = 'M ' + pts[0][0].toFixed(1) + ' ' + (top + plotH).toFixed(1);
            pts.forEach(function (p) { area += ' L ' + p[0].toFixed(1) + ' ' + p[1].toFixed(1); });
            area += ' L ' + pts[pts.length - 1][0].toFixed(1) + ' ' + (top + plotH).toFixed(1) + ' Z';
            s += '<path d="' + area + '" fill="url(#ptArea)"/>';
            s += '<polyline points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="none" stroke="#ffb74d" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/>';
        }
        var ice = null, peak = null;
        data.forEach(function (r) {
            if (r.up == null) return;
            if (!ice || r.up < ice.up) ice = r;
            if (!peak || r.up > peak.up) peak = r;
        });
        data.forEach(function (r, i) {
            var isT = r.date === today, sel = state.sel === r.date;
            if (sel || isT) s += '<rect class="pt-col" x="' + (L + step * i).toFixed(1) + '" y="10" width="' + step.toFixed(1) + '" height="' + (H - bot - 10) + '" fill="' + (isT ? '#ffb74d' : '#5a4a20') + '" opacity="' + (isT ? '0.09' : '0.14') + '" data-date="' + r.date + '"/>';
            if (r.up == null) return;
            var cx = x(i), cy = y(r.up);
            var mark = isIce(r) ? '#4dd0e1' : (isPeak(r) ? '#ef5350' : '#ffb74d');
            s += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (sel || isT ? 3.2 : 2) + '" fill="' + mark + '" stroke="#121212" stroke-width="0.8" data-date="' + r.date + '"/>';
            if (r === ice && r.up != null) s += '<text x="' + cx.toFixed(1) + '" y="' + Math.min(top + plotH - 2, cy + 12).toFixed(1) + '" text-anchor="middle" font-size="8" font-weight="bold" fill="#4dd0e1" data-date="' + r.date + '">冰点</text>';
            if (r === peak && r.up != null && r !== ice) s += '<text x="' + cx.toFixed(1) + '" y="' + Math.max(top + 8, cy - 7).toFixed(1) + '" text-anchor="middle" font-size="8" font-weight="bold" fill="#ef5350" data-date="' + r.date + '">高潮</text>';
            if (isT) {
                /* 今日若同时是极值，数值避开「冰点/高潮」标注 */
                var ny = (r === ice) ? Math.max(top + 8, cy - 8) : Math.min(top + plotH - 4, cy + 13);
                s += '<text x="' + (cx - 5).toFixed(1) + '" y="' + ny.toFixed(1) + '" text-anchor="end" font-size="8.5" font-weight="bold" fill="#ffb74d" data-date="' + r.date + '">' + r.up + '</text>';
            }
            if (i === n - 1 || (i % (n <= 15 ? 2 : 4) === 0 && i < n - 2)) {
                s += '<text x="' + cx.toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle" font-size="8" fill="' + (isT ? '#ffb74d' : '#6c6c6c') + '" data-date="' + r.date + '">' + md(r.date) + '</text>';
            }
        });
        s += '</svg>';
        return s;
    }

    function detailHtml(r) {
        if (!r) return '<span class="pt-dt-hint">点任意一天查看当日明细</span>';
        var tag = isIce(r) ? '<i class="pt-tag ice">冰点</i>' : (isPeak(r) ? '<i class="pt-tag peak">高潮</i>' : '');
        return '<b>' + esc(r.date) + '</b>' + tag +
            '<span>涨停 <em class="up">' + (r.zt != null ? r.zt : '—') + '</em></span>' +
            '<span>跌停 <em class="down">' + (r.dt != null ? r.dt : '—') + '</em></span>' +
            '<span>上涨 <em class="up">' + (r.up != null ? r.up : '—') + '</em></span>' +
            '<span>下跌 <em class="down">' + (r.down != null ? r.down : '—') + '</em></span>';
    }

    function summary(data) {
        var ice = null, peak = null;
        data.forEach(function (r) {
            if (r.up == null) return;
            if (!ice || r.up < ice.up) ice = r;
            if (!peak || r.up > peak.up) peak = r;
        });
        var t = [];
        if (ice) t.push('冰点 ' + md(ice.date) + '（上涨 ' + ice.up + (ice.dt != null ? ' · 跌停 ' + ice.dt : '') + '）');
        if (peak) t.push('高潮 ' + md(peak.date) + '（上涨 ' + peak.up + (peak.zt != null ? ' · 涨停 ' + peak.zt : '') + '）');
        return t.length ? t.join('　·　') : '历史数据加载中…';
    }

    function paint() {
        var root = state.root;
        if (!root) return;
        root.innerHTML = '';
        var data = state.days.slice(-state.span).filter(function (r) { return r.up != null || r.zt != null; });
        if (!data.length) {
            root.appendChild(el('div', 'pls-sect', '<div class="pls-sect-t">近 ' + state.span + ' 日情绪走势</div><div class="pt-empty">暂无历史数据</div>'));
            return;
        }
        var today = state.sel || data[data.length - 1].date;
        var sec = el('div', 'pls-sect pt-sect');
        var title = el('div', 'pls-sect-t');
        title.innerHTML = '<span>近 ' + state.span + ' 日情绪走势</span>';
        var seg = el('div', 'pt-seg');
        [15, 30].forEach(function (sp) {
            var b = el('span', 'pt-segb' + (state.span === sp ? ' on' : ''), sp + '日');
            b.onclick = function () { state.span = sp; state.sel = ''; paint(); };
            seg.appendChild(b);
        });
        title.appendChild(seg);
        sec.appendChild(title);

        var c1 = el('div', 'pt-card');
        c1.appendChild(el('div', 'pt-card-t', '涨跌停家数 <i>红柱涨停 · 绿柱跌停</i>'));
        var b1 = el('div', 'pt-chart');
        b1.innerHTML = renderBarChart(data, today);
        c1.appendChild(b1);
        sec.appendChild(c1);

        var c2 = el('div', 'pt-card');
        c2.appendChild(el('div', 'pt-card-t', '全市场上涨家数 <i>折线 + 情绪分带</i>'));
        var b2 = el('div', 'pt-chart');
        b2.innerHTML = renderUpChart(data, today);
        c2.appendChild(b2);
        sec.appendChild(c2);

        var dt = el('div', 'pt-detail');
        dt.innerHTML = detailHtml(state.sel ? (function () {
            var hit = null; data.forEach(function (r) { if (r.date === state.sel) hit = r; }); return hit;
        })() : data[data.length - 1]);
        sec.appendChild(dt);
        sec.appendChild(el('div', 'pt-sum', summary(data)));
        sec.appendChild(el('div', 'pt-note', (state.note ? '<span class="pt-warn">' + esc(state.note) + '</span> · ' : '') +
            '冰点：上涨<1000 或跌停显著压过涨停；高潮：上涨>4000 或涨停≥80且跌停≤10。历史：同花顺全市场日K与涨跌停池。'));

        /* 点击任意日期查看当日明细 */
        [b1, b2].forEach(function (box) {
            box.onclick = function (ev) {
                var node = ev.target;
                while (node && node !== box && !node.getAttribute('data-date')) node = node.parentNode;
                var day = node && node.getAttribute('data-date');
                if (!day) return;
                state.sel = state.sel === day ? '' : day;
                paint();
            };
        });
        root.appendChild(sec);
    }

    window.__YZ_PULSE_TREND__ = {
        render: function (container) {
            if (!container) return;
            /* 必须使用独立容器：pulse.js 每次 render 会重建整个 .pls-wrap，
               若直接往外层容器 paint() 会把温度计 / 晋级率 / 三池一起清空 */
            var holder = container.className === 'pt-holder' ? container : container.querySelector('.pt-holder');
            if (!holder) {
                holder = el('div', 'pt-holder');
                container.appendChild(holder);
            }
            state.root = holder;
            if (!state.days.length) { loadCache(); loadBase(); }
            paint();
            if (THS.has()) refresh();
        },
        refresh: function () { state.refreshed = false; state.loading = false; refresh(); },
        days: function () { return state.days.slice(); }
    };

    loadCache();
    loadBase();
})();
