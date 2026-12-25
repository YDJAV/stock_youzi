/* ============================================================
   游资动向 · 龙虎榜（同花顺官方）
   全部榜 / 机构榜 / 游资席位 / 题材聚合
   数据源：/api/a-share/special-data/dragon-tiger-list
     · stock_items 自带 concept_list（题材归属）、limit_reason、hot_rank、机构净额
     · hot_money_items 为游资席位（佛山系/章盟主等）及其买入明细
   题材聚合：按 concept_list 汇总龙虎净买额 → 一眼看清大资金往哪个题材跑
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;
    var THS = window.__YZ_THS__;

    var LS_PREFIX = 'yz_lhbpro_';
    var LS_VIEW = 'yz_lhbpro_view';
    var LS_TRACK = 'yz_rot_track';

    var initView = T.readJSON(LS_VIEW, 'all') || 'all';
    var state = {
        view: initView,
        type: initView === 'concept' ? 'all' : initView,
        date: '', tradeDate: '', data: null,
        loading: false, error: '', updatedAt: ''
    };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function pctOf(v) { return Number(v || 0) * 100; }

    function load(force) {
        if (!THS || !THS.has()) { state.error = '未配置数据源Key'; return Promise.reject(new Error('nokey')); }
        var ck = LS_PREFIX + (state.date || 'latest') + '_' + state.type;
        if (!force) {
            var c = T.readJSON(ck, null);
            if (c && c.data) {
                state.data = c.data; state.tradeDate = c.data.trade_date || '';
                state.updatedAt = c.at || ''; state.error = '';
                return Promise.resolve();
            }
        }
        state.loading = true; state.error = '';
        var path = '/api/a-share/special-data/dragon-tiger-list?board_type=' + state.type + (state.date ? '&date=' + state.date : '');
        return THS.get(path, 20000).then(function (d) {
            state.data = d; state.tradeDate = d.trade_date || '';
            state.updatedAt = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
            state.loading = false;
            T.writeJSON(ck, { data: d, at: state.updatedAt });
        }).catch(function (e) {
            state.loading = false;
            state.error = '龙虎榜加载失败：' + (e && e.message ? e.message : '网络异常');
            throw e;
        });
    }

    /* 题材名 → 加入轮动追踪 */
    function trackByName(name) {
        THS.boards(false).then(function (list) {
            var hit = null;
            list.forEach(function (b) { if (b.name === name) hit = b; });
            if (!hit) {
                list.forEach(function (b) { if (!hit && (b.name.indexOf(name) >= 0 || name.indexOf(b.name) >= 0)) hit = b; });
            }
            if (!hit) { T.toast('同花顺板块清单里没有「' + name + '」', 'err'); return; }
            var arr = T.readJSON(LS_TRACK, []) || [];
            var exist = false;
            arr.forEach(function (x) { if (x.code === hit.code) exist = true; });
            if (exist) { T.toast('已在追踪名单：' + hit.name); return; }
            arr.push({ code: hit.code, name: hit.name, kind: hit.kind, src: 'ths', at: Date.now() });
            T.writeJSON(LS_TRACK, arr);
            T.toast('已加入轮动追踪：' + hit.name, 'ok');
        }).catch(function () { T.toast('板块清单拉取失败', 'err'); });
    }

    /* ---------- 渲染 ---------- */
    function render(root) {
        root.innerHTML = '';
        var scroll = el('div', 'lhbpro-scroll');
        root.appendChild(scroll);

        var d = state.data || {};
        var n = state.type === 'hot_money' ? (d.hot_money_items || []).length : (d.stock_items || []).length;
        var head = el('div', 'hot-head');
        head.innerHTML = '<div class="hot-title">龙虎榜 · 同花顺官方 <span class="hot-count">' + n + (state.type === 'hot_money' ? ' 席位' : ' 只') + '</span></div>' +
            '<div class="hot-sub">' + (state.tradeDate ? state.tradeDate + ' 数据' : '') + (state.updatedAt ? ' · ' + state.updatedAt + ' 更新' : '') + ' · 点股票看K线</div>';
        scroll.appendChild(head);

        var seg = el('div', 'rot-src');
        [['all', '全部榜'], ['org', '机构榜'], ['hot_money', '游资席位'], ['concept', '题材聚合']].forEach(function (m) {
            var b = el('div', 'rot-src-btn' + (state.view === m[0] ? ' on' : ''), m[1]);
            b.onclick = function () {
                if (state.view === m[0] || state.loading) return;
                state.view = m[0]; T.writeJSON(LS_VIEW, m[0]);
                var need = m[0] === 'concept' ? 'all' : m[0];
                if (state.type !== need) {
                    state.type = need; state.data = null;
                    window.__renderLhbPro(root, true);
                } else { render(root); }
            };
            seg.appendChild(b);
        });
        scroll.appendChild(seg);

        /* 日期控制 */
        var dbar = el('div', 'lhbpro-date');
        var inp = el('input', 'lhbpro-dinp');
        inp.type = 'date'; inp.value = state.date || state.tradeDate || '';
        inp.onchange = function () { state.date = inp.value; state.data = null; window.__renderLhbPro(root, true); };
        var latest = el('span', 'lhbpro-dbtn', '最新');
        latest.onclick = function () { state.date = ''; state.data = null; window.__renderLhbPro(root, true); };
        dbar.appendChild(el('span', 'lhbpro-dlbl', '交易日'));
        dbar.appendChild(inp); dbar.appendChild(latest);
        scroll.appendChild(dbar);

        var msg = el('div', 'hot-msg');
        scroll.appendChild(msg);
        function fail(text, acts) {
            msg.innerHTML = '<span class="tp-hint err">' + text + '</span>';
            var bar = el('div', 'rot-src');
            bar.style.marginTop = '8px';
            (acts || []).forEach(function (a) {
                var b = el('div', 'rot-src-btn', a[0]);
                b.onclick = a[1];
                bar.appendChild(b);
            });
            msg.appendChild(bar);
        }
        var toClassic = ['切经典版', function () { if (window.__setLhbSrc) window.__setLhbSrc('classic'); }];
        var retry = ['重试', function () { state.data = null; window.__renderLhbPro(root, true); }];
        if (!THS) {
            fail('网页资源不完整（缺少 ths 调用层），说明上次热更新只写入了一部分。请完全退出 App 再打开一次让它补全；仍不行可先用经典版。', [retry, toClassic]);
            return;
        }
        if (!THS.has()) {
            fail('未配置数据源 Key，官方龙虎榜无法取数。到「我的」→ 数据源粘贴 Key 后即可使用。', [
                ['去设置Key', function () { var n = document.querySelector("#mNav .mnav-item[data-mod='mine']"); if (n) n.click(); }], toClassic]);
            return;
        }
        if (state.loading) { msg.innerHTML = '<span class="tp-hint">加载中…</span>'; return; }
        if (state.error) { fail(state.error, [retry, toClassic]); return; }
        if (!state.data) { fail('暂无数据', [retry, toClassic]); return; }
        msg.style.display = 'none';

        if (state.view === 'concept') renderConcepts(scroll);
        else if (state.view === 'hot_money') renderSeats(scroll);
        else renderStocks(scroll);
    }

    function stockRow(s, extra) {
        var row = el('div', 'lhbpro-card');
        var pct = pctOf(s.change);
        var net = Number(s.net_value || 0);
        row.innerHTML =
            '<div class="lhbpro-r1"><b>' + s.name + '</b><i>' + s.ticker + '</i>' +
            '<span class="lhbpro-pct ' + T.signClass(pct) + '">' + T.fmtPct(pct) + '</span>' +
            '<span class="lhbpro-net ' + T.signClass(net) + '">' + T.fmtMoney(net) + '</span></div>' +
            '<div class="lhbpro-r2">买入 ' + T.fmtMoney(s.buy_value) + ' · 卖出 ' + T.fmtMoney(s.sell_value) +
            ' · 机构净额 <span class="' + T.signClass(s.org_net_value) + '">' + T.fmtMoney(s.org_net_value) + '</span></div>' +
            '<div class="lhbpro-r3">人气 #' + (s.hot_rank || '—') + ' · 上榜 ' + (s.range_days || 1) + ' 日' +
            (extra || '') + (s.limit_reason ? ' · ' + s.limit_reason : '') + '</div>';
        var chips = el('div', 'lhbpro-chips');
        (s.concept_list || []).slice(0, 6).forEach(function (c) {
            var chip = el('span', 'lhbpro-chip', c.name);
            chip.onclick = function (e) { e.stopPropagation(); trackByName(c.name); };
            chips.appendChild(chip);
        });
        if ((s.concept_list || []).length) row.appendChild(chips);

        var add = el('span', 'hot-add lhbpro-add', '+池');
        add.onclick = function (e) {
            e.stopPropagation();
            if (window.__YZ_POOL__ && window.__YZ_POOL__.add) {
                var ok = window.__YZ_POOL__.add(String(s.ticker), s.name);
                add.textContent = ok ? '已加' : '在池'; add.classList.add('done');
            }
        };
        row.querySelector('.lhbpro-r1').appendChild(add);
        row.onclick = function () { if (window.__showKline) window.__showKline(String(s.ticker), s.name); };
        return row;
    }

    function renderStocks(scroll) {
        var items = (state.data.stock_items || []).slice();
        items.sort(function (a, b) { return Number(b.net_value || 0) - Number(a.net_value || 0); });
        if (!items.length) { scroll.appendChild(el('div', 'tp-hint', '该交易日无榜单数据（非交易日或尚未公布）')); return; }
        var list = el('div', 'lhbpro-list');
        items.forEach(function (s) {
            var extra = '';
            if (state.type === 'org') {
                extra = ' · 机构买 ' + (s.org_buy_num || 0) + ' 家/卖 ' + (s.org_sell_num || 0) + ' 家' +
                    ' · 游资净额 <span class="' + T.signClass(s.hot_money_net_value) + '">' + T.fmtMoney(s.hot_money_net_value) + '</span>';
            }
            list.appendChild(stockRow(s, extra));
        });
        scroll.appendChild(list);
        scroll.appendChild(el('div', 'rot-src-note', '净买额＝龙虎榜买入−卖出；点题材标签可把该题材加入「轮动 · 我的追踪」。'));
    }

    function renderSeats(scroll) {
        var seats = (state.data.hot_money_items || []).slice();
        seats.sort(function (a, b) { return Number(b.buying || 0) - Number(a.buying || 0); });
        if (!seats.length) { scroll.appendChild(el('div', 'tp-hint', '该交易日无游资席位数据')); return; }
        var list = el('div', 'lhbpro-list');
        seats.forEach(function (seat, i) {
            var card = el('div', 'lhbpro-seat');
            var h = el('div', 'lhbpro-seat-h');
            h.innerHTML = '<b>' + seat.name + '</b><span class="lhbpro-net ' + T.signClass(seat.buying) + '">' + T.fmtMoney(seat.buying) + '</span>' +
                '<i>' + (seat.rows || []).length + ' 只</i>';
            card.appendChild(h);
            var body = el('div', 'lhbpro-seat-b');
            (seat.rows || []).forEach(function (s) {
                var r = el('div', 'lhbpro-seat-r');
                var v = Number(s.hot_money_item_net_value || s.net_value || 0);
                r.innerHTML = '<span class="nm">' + s.name + '<i>' + s.ticker + '</i></span>' +
                    '<span class="' + T.signClass(pctOf(s.change)) + '">' + T.fmtPct(pctOf(s.change)) + '</span>' +
                    '<span class="' + T.signClass(v) + '">' + T.fmtMoney(v) + '</span>';
                r.onclick = function () { if (window.__showKline) window.__showKline(String(s.ticker), s.name); };
                body.appendChild(r);
            });
            if (i > 2) body.style.display = 'none';
            h.onclick = function () { body.style.display = body.style.display === 'none' ? '' : 'none'; };
            card.appendChild(body);
            list.appendChild(card);
        });
        scroll.appendChild(list);
        scroll.appendChild(el('div', 'rot-src-note', '金额为该席位当日龙虎榜净买入；点席位标题展开/收起明细。'));
    }

    function renderConcepts(scroll) {
        var items = state.data.stock_items || [];
        if (!items.length) { scroll.appendChild(el('div', 'tp-hint', '该交易日无榜单数据')); return; }
        var map = {};
        items.forEach(function (s) {
            var net = Number(s.net_value || 0);
            (s.concept_list || []).forEach(function (c) {
                var k = c.name;
                if (!map[k]) map[k] = { name: k, net: 0, cnt: 0, top: null };
                map[k].net += net; map[k].cnt++;
                if (!map[k].top || net > map[k].topNet) { map[k].top = s.name; map[k].topNet = net; }
            });
        });
        var arr = Object.keys(map).map(function (k) { return map[k]; });
        arr.sort(function (a, b) { return b.net - a.net; });
        var max = Math.max.apply(null, arr.map(function (x) { return Math.abs(x.net); }).concat([1]));

        var box = el('div', 'lhbpro-concepts');
        box.appendChild(el('div', 'rot-src-note', '把当日龙虎榜个股按题材归属汇总净买额（一只票可属多个题材，会重复计入）。点行加入轮动追踪。'));
        arr.slice(0, 40).forEach(function (c) {
            var row = el('div', 'lhbpro-crow');
            var w = Math.round(Math.abs(c.net) / max * 100);
            row.innerHTML = '<span class="nm">' + c.name + '<i>' + c.cnt + '只 · 龙头 ' + (c.top || '—') + '</i></span>' +
                '<span class="bar"><i class="' + (c.net >= 0 ? 'up' : 'down') + '" style="width:' + w + '%"></i></span>' +
                '<span class="val ' + T.signClass(c.net) + '">' + T.fmtMoney(c.net) + '</span>';
            row.onclick = function () { trackByName(c.name); };
            box.appendChild(row);
        });
        scroll.appendChild(box);
    }

    window.__renderLhbPro = function (container, force) {
        if (!container) return;
        render(container);
        if (state.loading) return;
        if (force || !state.data) {
            if (!THS || !THS.has()) { render(container); return; }
            state.loading = true; render(container);
            load(force).then(function () { render(container); }, function () { render(container); });
        }
    };
})();
