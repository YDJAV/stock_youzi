/* ============================================================
   游资动向 iOS 手机版交互层
   1) 关闭"本地代理"检测（iOS 直连龙虎榜接口，接口本身允许跨域）
   2) 把桌面三栏布局改成 列表 → 明细 的单栏结构
   3) 提供返回栈与底部返回按钮
   不修改原页面任何取数逻辑，只做展示层包装
   ============================================================ */
(function () {
    'use strict';

    /* ---------- localStorage 兜底（极端情况下 file:// 不可用） ---------- */
    try {
        localStorage.setItem('__probe__', '1');
        localStorage.removeItem('__probe__');
    } catch (e) {
        var mem = {};
        try {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                value: {
                    getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
                    setItem: function (k, v) { mem[k] = String(v); },
                    removeItem: function (k) { delete mem[k]; },
                    clear: function () { mem = {}; }
                }
            });
        } catch (e2) {}
    }

    /* ---------- 事件日志（便于排查，不影响功能） ---------- */
    var LOG = [];
    function log(s) {
        try {
            LOG.push((Date.now() % 1000000) + ' ' + s);
            if (LOG.length > 80) LOG.shift();
        } catch (e) {}
    }
    window.__LHB_LOG__ = function () { return LOG.slice(); };

    /* ---------- 直连模式：跳过 /status 代理探测 ---------- */
    window.checkProxy = function (callback) {
        window.PROXY_AVAILABLE = false;
        log('checkProxy -> direct');
        if (typeof callback === 'function') callback(true);
    };

    /* ---------- 禁止双指缩放 / 双击放大 ---------- */
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); }, false);
    var lastTouch = 0;
    document.addEventListener('touchend', function (e) {
        var now = Date.now();
        if (now - lastTouch <= 300) e.preventDefault();
        lastTouch = now;
    }, false);

    /* ---------- 状态：list / biz / stock ---------- */
    var stage = 'list';
    var userTap = false;
    var inGetSource = false;
    var suppressUntil = 0;
    var lastStock = '';          // 最近一次真实点击的股票代码（供K线按钮用）
    var kTipShown = false;

    function markTap() {
        userTap = true;
        log('tap');
        setTimeout(function () { userTap = false; }, 800);
    }
    document.addEventListener('pointerdown', markTap, true);
    document.addEventListener('touchstart', markTap, true);

    function panels() {
        var c = document.getElementById('content');
        return c ? Array.prototype.slice.call(c.children) : [];
    }

    function panelById(id) {
        var ps = panels();
        for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i];
        return null;
    }

    function applyStage() {
        /* 股票池/我的模块：#content 已由 app.js 隐藏，这里不再显示明细/浮动按钮 */
        var mod = window.__YZ_APP__ && window.__YZ_APP__.module;
        if (mod === 'pool' || mod === 'mine') {
            var b0 = document.getElementById('mBack'); if (b0) b0.style.display = 'none';
            var k0 = document.getElementById('mKline'); if (k0) k0.style.display = 'none';
            return;
        }
        var ps = panels();
        if (!ps.length) return;
        var list = ps[0];
        var biz = panelById('yybgp');
        var stock = panelById('lhb');

        var target = list;
        if (stage === 'stock' && stock) target = stock;
        else if (stage === 'biz' && biz) target = biz;

        for (var i = 0; i < ps.length; i++) {
            ps[i].style.display = (ps[i] === target) ? 'block' : 'none';
        }
        if (target) {
            target.scrollTop = 0;
            target.scrollLeft = 0;
            addScrollHint(target);
        }

        var back = document.getElementById('mBack');
        if (back) back.style.display = (target === list) ? 'none' : 'flex';

        var kb = document.getElementById('mKline');
        if (kb) {
            var showK = (stage === 'stock') && !!lastStock && typeof window.__showKline === 'function';
            kb.style.display = showK ? 'flex' : 'none';
            if (showK && !kTipShown) {
                kTipShown = true;
                showTip('点右下「K线」或长按股票名可看K线');
            }
        }
    }

    /* 表格比屏幕宽时，顶部提示可以左右滑动 */
    function addScrollHint(el) {
        setTimeout(function () {
            var table = el.querySelector('table');
            if (!table) return;
            var need = el.scrollWidth > el.clientWidth + 4;
            var hint = el.querySelector('.m-scroll-hint');
            if (need && !hint) {
                hint = document.createElement('div');
                hint.className = 'm-scroll-hint';
                hint.textContent = '← 左右滑动查看更多列 →';
                el.insertBefore(hint, el.firstChild);
            } else if (!need && hint) {
                hint.parentNode.removeChild(hint);
            }
        }, 60);
    }

    /* ---------- 包装原函数 ---------- */
    function wrap(name, nextStage) {
        var orig = window[name];
        if (typeof orig !== 'function' || orig.__wrapped) return;
        var wrapped = function () {
            if (nextStage === 'list') {
                stage = 'list';
                inGetSource = true;
                try {
                    return orig.apply(this, arguments);
                } finally {
                    inGetSource = false;
                    suppressUntil = Date.now() + 1200;
                    applyStage();
                    markActiveTab();
                }
            }
            var tapped = userTap && !inGetSource && Date.now() > suppressUntil;
            var r = orig.apply(this, arguments);
            log(name + ' tapped=' + tapped + ' stage=' + stage);
            if (tapped) {
                if (name === 'lhb' && arguments[0]) lastStock = String(arguments[0]).replace(/\D/g, '');
                stage = nextStage;
                suppressUntil = Date.now() + 900;   // 抑制紧接着的自动选中（列表首行）继续下钻
                applyStage();
            }
            return r;
        };
        wrapped.__wrapped = true;
        window[name] = wrapped;
    }

    function markActiveTab() {
        var anchors = document.querySelectorAll('#mHead .m-r2 a');
        var current = document.getElementById('px' + (window.fs || 1));
        for (var i = 0; i < anchors.length; i++) {
            if (anchors[i] === current) anchors[i].classList.add('active');
            else anchors[i].classList.remove('active');
        }
    }

    /* ---------- 头部重排：标题+搜索 / 页签 / 日期 ---------- */
    function layoutHeader() {
        var title = document.getElementById('title');
        if (!title || document.getElementById('mHead')) return false;

        var brand = title.querySelector('font');
        var tabs = title.querySelectorAll('a[id^="px"]');
        var dateBar = title.querySelector('.date-bar');
        var searchBox = document.getElementById('searchBox');
        if (!brand || !tabs.length) return false;

        var head = document.createElement('div');
        head.id = 'mHead';

        var r1 = document.createElement('div'); r1.className = 'm-r1';
        var r2 = document.createElement('div'); r2.className = 'm-r2';
        var r3 = document.createElement('div'); r3.className = 'm-r3';

        r1.appendChild(brand);
        if (searchBox) r1.appendChild(searchBox);
        for (var i = 0; i < tabs.length; i++) r2.appendChild(tabs[i]);
        if (dateBar) r3.appendChild(dateBar);

        head.appendChild(r1);
        head.appendChild(r2);
        head.appendChild(r3);

        title.innerHTML = '';
        title.appendChild(head);
        markActiveTab();
        /* 与 app.js 启动默认页保持一致，避免头部重排时先露出龙虎榜页签/日期栏 */
        try {
            var st = JSON.parse(localStorage.getItem('yz_settings') || '{}');
            var defMod = st.defaultModule || 'lhb';
            if (defMod === 'topic') { r2.style.display = 'none'; r3.style.display = 'none'; }
            else if (defMod === 'pool' || defMod === 'mine') { title.style.display = 'none'; }
        } catch (e) {}
        log('header laid out, tabs=' + tabs.length);
        return true;
    }

    /* ---------- 返回按钮 ---------- */
    function ensureBackButton() {
        if (document.getElementById('mBack')) return;
        var back = document.createElement('div');
        back.id = 'mBack';
        back.innerHTML = '‹ 返回';
        back.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (stage === 'stock' && document.getElementById('yybgp')) stage = 'biz';
            else stage = 'list';
            log('back -> ' + stage);
            applyStage();
        });
        document.body.appendChild(back);
    }

    /* ---------- K线按钮（股票明细层右下角） ---------- */
    function ensureKlineButton() {
        if (document.getElementById('mKline')) return;
        var btn = document.createElement('div');
        btn.id = 'mKline';
        btn.innerHTML = 'K线';
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (lastStock && typeof window.__showKline === 'function') {
                window.__showKline(lastStock);
            }
        });
        document.body.appendChild(btn);
    }

    /* ---------- 启动 ---------- */
    window.__LHB_STAGE__ = function () {
        return { stage: stage, tap: userTap, inGetSource: inGetSource, wrapped: !!(window.lhb && window.lhb.__wrapped) };
    };

    /* 允许其他模块（如题材页）直接把界面推到某一层 */
    window.__LHB_SET_STAGE__ = function (s) {
        if (s !== 'list' && s !== 'biz' && s !== 'stock') return;
        stage = s;
        suppressUntil = Date.now() + 600;
        applyStage();
    };

    /* ---------- 手势：下拉刷新 / 右滑返回 / 长按复制 ---------- */
    function currentPanel() {
        var c = document.getElementById('content');
        if (!c) return null;
        for (var i = 0; i < c.children.length; i++) {
            if (c.children[i].style.display !== 'none') return c.children[i];
        }
        return c.children[0] || null;
    }

    function refreshCurrent() {
        try {
            suppressUntil = Date.now() + 800;
            getSource(typeof window.fs === 'number' ? window.fs : 1);
            showTip('已刷新');
        } catch (e) { log('refresh fail ' + e.message); }
    }

    /* 从触点元素识别股票代码：卡片 title="名称 代码" 或表格 <a onclick='lhb("code",...)'> */
    function stockCodeFrom(el) {
        if (!el || !el.closest) return '';
        var card = el.closest('.yzy-stock-item');
        if (card) {
            var t = card.getAttribute('title') || '';
            var m = t.match(/(\d{6})\s*$/);
            if (m) return m[1];
        }
        var a = el.closest('a');
        if (a) {
            var oc = a.getAttribute('onclick') || '';
            var m2 = oc.match(/lhb\(\s*["'](\d{6})["']/);
            if (m2) return m2[1];
        }
        return '';
    }

    var tipEl = null;
    function showTip(msg) {
        try {
            if (!tipEl) {
                tipEl = document.createElement('div');
                tipEl.id = 'mTip';
                document.body.appendChild(tipEl);
            }
            tipEl.textContent = msg;
            tipEl.style.opacity = '1';
            clearTimeout(tipEl.__t);
            tipEl.__t = setTimeout(function () { tipEl.style.opacity = '0'; }, 1200);
        } catch (e) {}
    }

    function copyText(text) {
        text = (text || '').trim();
        if (!text) return false;
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, ta.value.length);
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            if (ok) { showTip('已复制 ' + text); return true; }
        } catch (e) {}
        return false;
    }

    function bindGestures() {
        var content = document.getElementById('content');
        if (!content || content.__gestureBound) return;
        content.__gestureBound = true;

        var startX = 0, startY = 0, startT = 0, pulling = false, dx = 0, dy = 0, moved = false;
        var longTimer = null, longTarget = null;

        content.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) return;
            var t = e.touches[0];
            startX = t.clientX; startY = t.clientY; startT = Date.now();
            pulling = false; dx = 0; dy = 0; moved = false;

            longTarget = e.target;
            clearTimeout(longTimer);
            longTimer = setTimeout(function () {
                if (moved) return;
                /* 板块切换标签上长按不做任何事（避免误复制/误进K线） */
                if (longTarget && longTarget.closest && longTarget.closest('.mk-tabs, .mk-tab')) return;
                /* 长按股票（卡片或表格里的股票名链接）→ 直接看K线 */
                var code = stockCodeFrom(longTarget);
                if (code && typeof window.__showKline === 'function') {
                    window.__showKline(code);
                    return;
                }
                var cell = longTarget;
                var txt = cell && cell.textContent ? cell.textContent.trim() : '';
                if (txt && txt.length < 60) copyText(txt);
            }, 650);
        }, { passive: true });

        content.addEventListener('touchmove', function (e) {
            if (e.touches.length !== 1) return;
            var t = e.touches[0];
            dx = t.clientX - startX;
            dy = t.clientY - startY;
            if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
                moved = true;
                clearTimeout(longTimer);
            }
            var p = currentPanel();
            if (p && p.scrollTop <= 0 && dy > 12 && Math.abs(dy) > Math.abs(dx)) pulling = true;
        }, { passive: true });

        content.addEventListener('touchend', function (e) {
            clearTimeout(longTimer);
            if (pulling && dy > 70 && Date.now() - startT < 1500) {
                pulling = false;
                refreshCurrent();
                return;
            }
            if (!moved && dy < 6 && Math.abs(dx) < 6) return;   // 是点击，交给原逻辑

            /* 右滑返回：仅在明细层生效，且横向位移明显大于纵向；
               表格本身可以横向滚动时不抢手势 */
            var pnl = currentPanel();
            var canScrollX = pnl && pnl.scrollWidth > pnl.clientWidth + 4;
            if (dx > 70 && Math.abs(dx) > Math.abs(dy) * 1.6 && stage !== 'list' && !canScrollX) {
                e.preventDefault();
                if (stage === 'stock' && document.getElementById('yybgp')) stage = 'biz';
                else stage = 'list';
                applyStage();
            }
        }, false);
    }

    var tries = 0;
    var booted = false;

    function boot() {
        tries++;
        var ready = layoutHeader();
        if (!ready && tries < 120) { setTimeout(boot, 120); return; }
        if (booted) return;
        booted = true;

        ensureBackButton();
        ensureKlineButton();
        wrap('getSource', 'list');
        wrap('lhb', 'stock');
        wrap('yybgp', 'biz');
        bindGestures();

        stage = 'list';
        applyStage();

        var anchors = document.querySelectorAll('#mHead .m-r2 a');
        for (var i = 0; i < anchors.length; i++) {
            anchors[i].addEventListener('click', function () { setTimeout(markActiveTab, 0); }, false);
        }

        var content = document.getElementById('content');
        if (content && window.MutationObserver) {
            var t = null;
            new MutationObserver(function () {
                clearTimeout(t);
                t = setTimeout(function () { applyStage(); markActiveTab(); }, 60);
            }).observe(content, { childList: true });
        }
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        setTimeout(boot, 60);
    } else {
        document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 60); }, false);
    }
    window.addEventListener('load', function () { setTimeout(boot, 200); }, false);
})();
