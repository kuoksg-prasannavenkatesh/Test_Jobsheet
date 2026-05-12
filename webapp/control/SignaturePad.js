sap.ui.define([
    "sap/ui/core/Control",
    "sap/ui/Device",
    "sap/m/MessageToast"
], function (Control, Device, MessageToast) {
    "use strict";

    return Control.extend("kuokjobsheet.control.SignaturePad", {
        metadata: {
            properties: {
                width: { type: "sap.ui.core.CSSSize", defaultValue: "300px" },
                height: { type: "sap.ui.core.CSSSize", defaultValue: "150px" },
                signatureData: { type: "string", defaultValue: "" }
            },
            events: {
                signatureChange: {}
            }
        },

        renderer: function (oRm, oControl) {
            console.log("SignaturePad: Rendering control ID: " + oControl.getId());
            oRm.openStart("div", oControl);
            oRm.class("signaturePad");
            oRm.style("width", oControl.getWidth());
            oRm.style("height", oControl.getHeight());
            oRm.style("position", "relative");
            oRm.openEnd();
            oRm.openStart("canvas");
            oRm.attr("id", oControl.getId() + "-canvas");
            oRm.style("border", "1px solid #d3d3d3");
            oRm.style("border-radius", "4px");
            oRm.style("background-color", "#ffffff");
            oRm.style("cursor", "crosshair");
            oRm.style("touch-action", "none");
            oRm.style("width", "100%");
            oRm.style("height", "100%");
            oRm.style("display", "block");
            oRm.openEnd();
            oRm.close("canvas");
            oRm.close("div");
        },

        onAfterRendering: function () {
            console.log("SignaturePad: After rendering for control ID: " + this.getId());
            this._initializeCanvas();
            // Load signature after canvas is initialized
            setTimeout(() => {
                this._loadSignature();
            }, 100);
        },

        _initializeCanvas: function () {
            var canvasId = this.getId() + "-canvas";
            var canvas = document.getElementById(canvasId);
            
            if (!canvas) {
                console.error("SignaturePad: Canvas element not found for control ID: " + this.getId());
                MessageToast.show("Failed to initialize signature pad");
                return;
            }

            // Get actual canvas dimensions
            var rect = canvas.getBoundingClientRect();
            var width = parseInt(this.getWidth()) || rect.width || 300;
            var height = parseInt(this.getHeight()) || rect.height || 150;

            // Set canvas resolution
            var devicePixelRatio = window.devicePixelRatio || 1;
            canvas.width = width * devicePixelRatio;
            canvas.height = height * devicePixelRatio;
            
            // Scale canvas back down using CSS
            canvas.style.width = width + "px";
            canvas.style.height = height + "px";

            var ctx = canvas.getContext("2d");
            if (!ctx) {
                console.error("SignaturePad: Failed to get 2D context for control ID: " + this.getId());
                MessageToast.show("Failed to initialize signature pad context");
                return;
            }

            // Scale the drawing context so everything draws at the correct size
            ctx.scale(devicePixelRatio, devicePixelRatio);
            
            // Set drawing properties
            ctx.strokeStyle = "#000000";
            ctx.lineWidth = 2;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.imageSmoothingEnabled = true;

            // Fill with white background
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);

            // Store references
            this._canvas = canvas;
            this._ctx = ctx;
            this._canvasWidth = width;
            this._canvasHeight = height;
            this._isDrawing = false;
            this._hasDrawing = false;

            // Remove old event listeners if they exist
            this._removeEventListeners();
            
            // Bind new event listeners
            this._bindEvents();
            
            console.log("SignaturePad: Initialized successfully for control ID: " + this.getId());
        },

        _removeEventListeners: function () {
            if (this._canvas && this._eventHandlers) {
                this._canvas.removeEventListener("mousedown", this._eventHandlers.mousedown);
                this._canvas.removeEventListener("mousemove", this._eventHandlers.mousemove);
                this._canvas.removeEventListener("mouseup", this._eventHandlers.mouseup);
                this._canvas.removeEventListener("mouseleave", this._eventHandlers.mouseleave);
                this._canvas.removeEventListener("touchstart", this._eventHandlers.touchstart);
                this._canvas.removeEventListener("touchmove", this._eventHandlers.touchmove);
                this._canvas.removeEventListener("touchend", this._eventHandlers.touchend);
                this._canvas.removeEventListener("touchcancel", this._eventHandlers.touchcancel);
            }
        },

        _bindEvents: function () {
            var canvas = this._canvas;
            if (!canvas) return;

            var that = this;

            // Calculate position relative to canvas
            var getEventPos = function (e) {
                var rect = canvas.getBoundingClientRect();
                var clientX = e.touches && e.touches.length > 0 ? e.touches[0].clientX : e.clientX;
                var clientY = e.touches && e.touches.length > 0 ? e.touches[0].clientY : e.clientY;
                return {
                    x: clientX - rect.left,
                    y: clientY - rect.top
                };
            };

            // Mouse and touch event handlers
            var startDrawing = function (e) {
                e.preventDefault();
                e.stopPropagation();
                
                that._isDrawing = true;
                var pos = getEventPos(e);
                
                that._ctx.beginPath();
                that._ctx.moveTo(pos.x, pos.y);
                
                console.log("SignaturePad: Started drawing at", pos.x, pos.y);
            };

            var draw = function (e) {
                if (!that._isDrawing) return;
                
                e.preventDefault();
                e.stopPropagation();
                
                var pos = getEventPos(e);
                that._ctx.lineTo(pos.x, pos.y);
                that._ctx.stroke();
                
                that._hasDrawing = true;
            };

            var stopDrawing = function (e) {
                if (!that._isDrawing) return;
                
                e.preventDefault();
                e.stopPropagation();
                
                that._isDrawing = false;
                
                // Only save signature data if there was actual drawing
                if (that._hasDrawing) {
                    // Small delay to ensure drawing is complete
                    setTimeout(function() {
                        var signatureData = canvas.toDataURL("image/png");
                        that.setProperty("signatureData", signatureData, true); // Suppress rerendering
                        that.fireSignatureChange();
                        console.log("SignaturePad: Signature saved for control ID: " + that.getId());
                    }, 50);
                }
            };

            // Store event handlers for cleanup
            this._eventHandlers = {
                mousedown: startDrawing,
                mousemove: draw,
                mouseup: stopDrawing,
                mouseleave: stopDrawing,
                touchstart: startDrawing,
                touchmove: draw,
                touchend: stopDrawing,
                touchcancel: stopDrawing
            };

            // Add event listeners
            canvas.addEventListener("mousedown", this._eventHandlers.mousedown, { passive: false });
            canvas.addEventListener("mousemove", this._eventHandlers.mousemove, { passive: false });
            canvas.addEventListener("mouseup", this._eventHandlers.mouseup, { passive: false });
            canvas.addEventListener("mouseleave", this._eventHandlers.mouseleave, { passive: false });
            
            // Touch events
            canvas.addEventListener("touchstart", this._eventHandlers.touchstart, { passive: false });
            canvas.addEventListener("touchmove", this._eventHandlers.touchmove, { passive: false });
            canvas.addEventListener("touchend", this._eventHandlers.touchend, { passive: false });
            canvas.addEventListener("touchcancel", this._eventHandlers.touchcancel, { passive: false });

            console.log("SignaturePad: Event listeners bound for control ID: " + this.getId());
        },

        _loadSignature: function () {
            var sSignatureData = this.getSignatureData();
            if (sSignatureData && this._canvas && this._ctx) {
                var img = new Image();
                var that = this;
                
                img.onload = function () {
                    // Clear canvas
                    that._ctx.clearRect(0, 0, that._canvasWidth, that._canvasHeight);
                    
                    // Fill with white background
                    that._ctx.fillStyle = "#ffffff";
                    that._ctx.fillRect(0, 0, that._canvasWidth, that._canvasHeight);
                    
                    // Draw the signature image
                    that._ctx.drawImage(img, 0, 0, that._canvasWidth, that._canvasHeight);
                    that._hasDrawing = true;
                    
                    console.log("SignaturePad: Signature loaded for control ID: " + that.getId());
                };
                
                img.onerror = function () {
                    console.error("SignaturePad: Error loading signature image for control ID: " + that.getId());
                    MessageToast.show("Failed to load signature");
                };
                
                img.src = sSignatureData;
            }
        },

        // Method to get signature data (called from controller)
        getSignatureData: function () {
            return this.getProperty("signatureData");
        },

        // Method to set signature data (called from controller)
        setSignatureData: function (sData) {
            this.setProperty("signatureData", sData, true); // Suppress rerendering
            if (sData && this._canvas) {
                this._loadSignature();
            }
        },

        // Method to get canvas element (for controller use)
        getCanvasElement: function () {
            return this._canvas;
        },

        // Method to clear signature
        clear: function () {
            if (this._ctx && this._canvas) {
                // Clear the canvas
                this._ctx.clearRect(0, 0, this._canvasWidth, this._canvasHeight);
                
                // Fill with white background
                this._ctx.fillStyle = "#ffffff";
                this._ctx.fillRect(0, 0, this._canvasWidth, this._canvasHeight);
                
                // Reset drawing state
                this._hasDrawing = false;
                this._isDrawing = false;
                
                // Clear signature data
                this.setProperty("signatureData", "", true); // Suppress rerendering
                this.fireSignatureChange();
                
                console.log("SignaturePad: Cleared for control ID: " + this.getId());
            }
        },

        // Check if signature exists
        hasSignature: function () {
            return this._hasDrawing && this.getSignatureData() !== "";
        },

        onBeforeRendering: function () {
            // Clean up event listeners before rerendering
            this._removeEventListeners();
        },

        onExit: function () {
            // Clean up when control is destroyed
            this._removeEventListeners();
            this._canvas = null;
            this._ctx = null;
            this._eventHandlers = null;
        }
    });
});