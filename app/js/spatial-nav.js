(function () {
    'use strict';

    // Spatial D-Pad & LG Magic Remote navigation engine
    function getFocusableElements() {
        var modal = document.querySelector('.modal-backdrop.open');
        var root = modal || document;
        var nodes = root.querySelectorAll('button:not([disabled]), input:not([disabled]), .focusable');
        var visible = [];
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            var rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                visible.push(el);
            }
        }
        return visible;
    }

    function moveFocus(direction) {
        var current = document.activeElement;
        var items = getFocusableElements();
        if (items.length === 0) return;

        if (!current || items.indexOf(current) === -1) {
            items[0].focus();
            return;
        }

        var cRect = current.getBoundingClientRect();
        var cx = cRect.left + cRect.width / 2;
        var cy = cRect.top + cRect.height / 2;

        var best = null;
        var bestScore = Infinity;

        for (var i = 0; i < items.length; i++) {
            var el = items[i];
            if (el === current) continue;
            var r = el.getBoundingClientRect();
            var x = r.left + r.width / 2;
            var y = r.top + r.height / 2;
            var dx = x - cx;
            var dy = y - cy;

            var valid = false;
            var primary = 0;
            var secondary = 0;

            if (direction === 'right' && dx > 10) {
                valid = true; primary = dx; secondary = Math.abs(dy);
            } else if (direction === 'left' && dx < -10) {
                valid = true; primary = -dx; secondary = Math.abs(dy);
            } else if (direction === 'down' && dy > 10) {
                valid = true; primary = dy; secondary = Math.abs(dx);
            } else if (direction === 'up' && dy < -10) {
                valid = true; primary = -dy; secondary = Math.abs(dx);
            }

            if (valid) {
                var score = primary + secondary * 2.2;
                if (score < bestScore) {
                    bestScore = score;
                    best = el;
                }
            }
        }

        if (best) {
            best.focus();
            if (best.scrollIntoView) {
                best.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
        }
    }

    document.addEventListener('keydown', function (e) {
        var key = e.key;
        var code = e.keyCode;
        var active = document.activeElement;
        var isTextInput = active && active.tagName === 'INPUT';

        // LG webOS Back key is keyCode 461
        if (code === 461 || key === 'Escape' || (key === 'Backspace' && !isTextInput)) {
            e.preventDefault();
            if (window.NexoraApp && window.NexoraApp.handleBack) {
                window.NexoraApp.handleBack();
            }
            return;
        }

        // Physical number keys 0-9 on LG Remote directly append when on Home screen
        if (!isTextInput && code >= 48 && code <= 57) {
            if (window.NexoraApp && window.NexoraApp.handleRemoteDigit) {
                window.NexoraApp.handleRemoteDigit(String(code - 48));
            }
            return;
        }

        if (key === 'ArrowUp' || code === 38) {
            e.preventDefault();
            moveFocus('up');
        } else if (key === 'ArrowDown' || code === 40) {
            e.preventDefault();
            moveFocus('down');
        } else if ((key === 'ArrowLeft' || code === 37) && !isTextInput) {
            e.preventDefault();
            moveFocus('left');
        } else if ((key === 'ArrowRight' || code === 39) && !isTextInput) {
            e.preventDefault();
            moveFocus('right');
        }
    });
})();
