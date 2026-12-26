/* A steady timer for sync.js: it keeps its pace while the billing page is behind other windows. */
'use strict';
var timer = null;
self.onmessage = function (e) {
  clearInterval(timer);
  timer = setInterval(function () { self.postMessage(0); }, e.data);
};
