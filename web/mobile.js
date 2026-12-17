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

    /* ---------- 启动 ---------- */
    window.__LHB_STAGE__ = function () {
        return { stage: stage, tap: userTap, inGetSource: inGetSource, wrapped: !!(window.lhb && window.lhb.__wrapped) };
    };

    var tries = 0;
    var booted = false;

    function boot() {
        tries++;
        var ready = layoutHeader();
        if (!ready && tries < 120) { setTimeout(boot, 120); return; }
        if (booted) return;
        booted = true;

        ensureBackButton();
        wrap('getSource', 'list');
        wrap('lhb', 'stock');
        wrap('yybgp', 'biz');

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
