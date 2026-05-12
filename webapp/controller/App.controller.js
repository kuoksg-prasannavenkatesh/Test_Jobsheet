sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/Device"
], function (Controller, JSONModel, Device) {
    "use strict";

    return Controller.extend("kuokjobsheet.controller.App", {

        /* =========================================================== */
        /* Lifecycle                                                   */
        /* =========================================================== */

        onInit: function () {

            // Device Model
            var oDeviceModel = new JSONModel(Device);
            oDeviceModel.setDefaultBindingMode("OneWay");
            this.getView().setModel(oDeviceModel, "device");

            // User Params
            var oParams = this._getUrlParameters();
            var sEmail = oParams.email;
            var sRole = oParams.role?.split("#")[0];

            var oUserModel = new JSONModel({
                email: sEmail,
                role: sRole
            });

            this.getOwnerComponent().setModel(oUserModel, "user");

            this.oRouter = this.getOwnerComponent().getRouter();

            var sHash = window.location.hash;
            if (!sHash || sHash === "#" || sHash === "#/") {
                this._navigateToDashboard(sRole);
            }
        },

        /* =========================================================== */
        /* Side Navigation (Correct Way)                               */
        /* =========================================================== */

        onSideNavButtonPress: function () {
            var oToolPage = this.byId("toolPage");
            var bExpanded = oToolPage.getSideExpanded();
            oToolPage.setSideExpanded(!bExpanded);
        },

        /* =========================================================== */
        /* URL Parameter Helpers                                       */
        /* =========================================================== */

        _getUrlParameters: function () {
            var oUrlParams = {};
            var sUrl = window.location.href;

            var iParamsIndex = sUrl.indexOf('?');
            var iHashIndex = sUrl.indexOf('#');

            if (iParamsIndex !== -1 && (iHashIndex === -1 || iParamsIndex < iHashIndex)) {
                var sParamsString = sUrl.slice(iParamsIndex + 1);
                if (iHashIndex !== -1) {
                    sParamsString = sParamsString.slice(0, iHashIndex - iParamsIndex - 1);
                }
                this._parseParameters(sParamsString, oUrlParams);
            }

            if (iHashIndex !== -1) {
                var sHashPart = sUrl.slice(iHashIndex + 1);
                var iHashParamsIndex = sHashPart.indexOf('?');
                if (iHashParamsIndex !== -1) {
                    var sHashParams = sHashPart.slice(iHashParamsIndex + 1);
                    this._parseParameters(sHashParams, oUrlParams);
                }
            }

            return oUrlParams;
        },

        _parseParameters: function (sParamsString, oUrlParams) {
            if (sParamsString) {
                var aParams = sParamsString.split('&');
                aParams.forEach(function (param) {
                    var aKeyValue = param.split('=');
                    if (aKeyValue.length >= 2) {
                        oUrlParams[aKeyValue[0]] = decodeURIComponent(aKeyValue[1]);
                    }
                });
            }
        },

        /* =========================================================== */
        /* Role Based Routing                                          */
        /* =========================================================== */

        _isApproverRole: function (sRole) {
            var aApproverRoles = [
                "PAX_JS_APPROVER",
                "PAX_JS_APPROVER_DISPLAY"
            ];
            return sRole && aApproverRoles.includes(sRole);
        },

        _isReportRole: function (sRole) {
            var aReportRoles = [
                "PAX_JS_REPORT_JS_01",
                "PAX_JS_REPORT_JS_02",
                "PAX_JS_REPORT_JS_03",
                "PAX_JS_REPORT_JS_04",
                "PAX_JS_REPORT_JS_05",
                "PAX_JS_REPORT_JS_06",
                "PAX_JS_REPORT_JS_07",
                "PAX_JS_REPORT_JS_08",
                "PAX_JS_REPORT_JS_09"
            ];
            return sRole && aReportRoles.includes(sRole);
        },

        _navigateToDashboard: function (sRole) {
            if (this._isApproverRole(sRole)) {
                this.oRouter.navTo("ApproverDashboard");
            } else if (this._isReportRole(sRole)) {
                this.oRouter.navTo("");
            } else {
                this.oRouter.navTo("dashboard");
            }
        },

        /* =========================================================== */
        /* Navigation                                                  */
        /* =========================================================== */

        onNavItemSelect: function (oEvent) {
            sessionStorage.removeItem('selectedRow');

            var oItem = oEvent.getParameter("item");
            var sKey = oItem.getKey();

            if (sKey === "dashboard") {
                var oUserModel = this.getOwnerComponent().getModel("user");
                var sRole = oUserModel.getProperty("/role");
                this._navigateToDashboard(sRole);
            }
        },

        onReports: function () {
            this.getOwnerComponent().getRouter().navTo("Reports");
        }

    });
});