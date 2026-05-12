sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/export/Spreadsheet",
    "sap/ui/export/library",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, MessageToast, MessageBox, Spreadsheet, exportLibrary, API   ) {
    "use strict";

    var EdmType = exportLibrary.EdmType;

    var BASE_URL    = API.BASE_URL;
    var REPORTS_URL = BASE_URL + API.REPORT;
    var AUTH_HEADER = "Basic " + btoa(`${API.USER_NAME}:${API.PASSWORD}`);

    var MIN_SEARCH_CHARS = 2;
    var DEBOUNCE_MS      = 400;

    return Controller.extend("kuokjobsheet.controller.Reports", {

        /* =========================================================== */
        /* Role Configuration                                          */
        /* =========================================================== */
        ROLE_CONFIG: {
            "PAX_JS_REPORT_JS_01": {
                title:               "MHR 204 \u2013 Manhour Pending Submission",
                // baseFilter is blank — allocation filter is built dynamically from the dropdown
                baseFilter:          "",
                showProjectFilters:  false,
                statusOptions:       [],
                showStatusFilter:    false,
                showAllocationFilter: true
            },
            "PAX_JS_REPORT_JS_02": {
                title:      "MHR 209 \u2013 Individual Project Manhour Report (Yard & Subcontractors)",
                baseFilter: "JsStatus_js eq 'Approved' or JsStatus_js eq 'Reversed'",
                showProjectFilters: true,
                statusOptions: [
                    { key: "Approved", text: "Approved" },
                    { key: "Revapprove", text: "Reversal Approve" }
                ],
                showStatusFilter: true
            },
            "PAX_JS_REPORT_JS_03": {
                title:      "MHR 241 - Manhour Pending SRM/PJM Approval",
                baseFilter: "JsStatus_js eq 'Pending'",
                showProjectFilters: true,
                statusOptions: [],
                showStatusFilter: false
            },
            "PAX_JS_REPORT_JS_04": {
    title:      "Project Work Order Man Hours Report",
    baseFilter: "",
    showProjectFilters: true,
    statusOptions: [
        { key: "Draft", text: "Draft" },
        { key: "Pending", text: "Pending" },
        { key: "Approved", text: "Approved" },
        { key: "Returned", text: "Returned" },
        { key: "Reversed", text: "Reversed" },
        { key: "Revapprove", text: "Reversal Approve" }
    ],
    showStatusFilter: true
},
            "PAX_JS_REPORT_JS_05": {
                title:      "Pending for Approval & Returned Report",
                baseFilter: "JsStatus_js eq 'Pending' or JsStatus_js eq 'Returned'",
                showProjectFilters: true,
                statusOptions: [
                    { key: "Pending",  text: "Pending" },
                    { key: "Returned", text: "Returned" }
                ],
                showStatusFilter: true
            },
            "PAX_JS_REPORT_JS_06": {
                title:      "Pending for Approval",
                baseFilter: "JsStatus_js eq 'Pending'",
                showProjectFilters: true,
                statusOptions: [],
                showStatusFilter: false
            },
            "PAX_JS_REPORT_JS_07": {
                title:      "Pending for Submission",
                baseFilter: "(JsStatus_js eq 'Draft' or JsStatus_js eq 'DRAFT')",
                showProjectFilters: true,
                statusOptions: [],
                showStatusFilter: false
            },
            "PAX_JS_REPORT_JS_08": {
                title:      "Returned Jobsheet",
                baseFilter: "JsStatus_js eq 'Returned'",
                showProjectFilters: true,
                statusOptions: [],
                showStatusFilter: false
            },
            "PAX_JS_REPORT_JS_09": {
    title:      "SAP Posting Failed and Posted",
    baseFilter: "JsSap_status eq 'Failed' or JsSap_status eq 'Posted'",
    showProjectFilters: true,
    statusOptions: [
        { key: "Posted", text: "Posted" },
        { key: "Failed", text: "Failed" }
    ],
    showStatusFilter: true
}
        },

        /* =========================================================== */
        /* Lifecycle                                                   */
        /* =========================================================== */
        onInit: function () {
            var oParams     = this._getUrlParams();
            this.getView().setModel(new JSONModel(oParams), "user");

            var sRole       = oParams.role || "";
            var oRoleConfig = this.ROLE_CONFIG[sRole] || { title: "Reports", baseFilter: "", showProjectFilters: true, statusOptions: [], showStatusFilter: false };

            this._currentRole   = sRole;
            this._roleConfig    = oRoleConfig;
            this._activeFilters = null;

            // Allowed Bukrs (company codes) fetched from ZAPIT_BTP_AGR_51_SRV for this user+role
            // Set to null = not yet loaded, [] = loaded but empty, [...] = loaded with values
            this._allowedBukrs  = null;
            this._userEmail     = (oParams.email || "").trim();

            // Department model
var oDeptModel = new JSONModel({ results: [] });
oDeptModel.setSizeLimit(1000);
this.getView().setModel(oDeptModel, "department");
            

            // Internal selected keys for token-based multi-selects (like ApproverDashboard)
            this._selectedProjectKeys   = [];
            this._selectedWBSKeys       = [];
            this._selectedNetworkKeys   = [];
            this._selectedActivityKeys  = [];
            this._selectedWorkOrderKeys = [];

            // Debounce timers
            this._projectDebounce   = null;
            this._wbsDebounce       = null;
            this._networkDebounce   = null;
            this._activityDebounce  = null;
            this._workOrderDebounce = null;

            // Main data model
            this.getView().setModel(new JSONModel({ tableRecords: [] }));

            // View model
            this.getView().setModel(new JSONModel({
                reportTitle:          oRoleConfig.title,
                recordCount:          0,
                dataLoaded:           false,
                busy:                 false,
                showProjectFilters:   oRoleConfig.showProjectFilters,
                showStatusFilter:     oRoleConfig.showStatusFilter,
                showAllocationFilter: oRoleConfig.showAllocationFilter || false,
                isAuthorized:         true,
                authChecked:          false,
                isTimesheetData:       false
            }), "view");

            // Pagination model
            this.getView().setModel(new JSONModel({
                currentPage:  1,
                itemsPerPage: 10,
                totalPages:   0,
                totalItems:   0
            }), "pagination");

            // Company Code model
            var oCompanyModel = new JSONModel({ results: [] });
            oCompanyModel.setSizeLimit(1000);
            this.getView().setModel(oCompanyModel, "company");

            // Status options model
            var aStatusOpts = [{ key: "All", text: "All" }].concat(oRoleConfig.statusOptions || []);
            if (!oRoleConfig.showStatusFilter) { aStatusOpts = []; }
            this.getView().setModel(new JSONModel({ results: aStatusOpts }), "statusOptions");

            // Allocation options model (for Report 01 only)
            this.getView().setModel(new JSONModel({
                results: [
                    { key: "All",  text: "All" },
                    { key: "FULL", text: "Fully Allocated" },
                    { key: "PAR",  text: "Partially Allocated" },
                    { key: "NALL", text: "Not Allocated" }
                ]
            }), "allocationOptions");

            // Filter suggestion models (for search-as-you-type)
            var oFilterModel = new JSONModel({
                projectSuggestions:   [],
                projectSearching:     false,
                wbsSuggestions:       [],
                wbsSearching:         false,
                networkSuggestions:   [],
                networkSearching:     false,
                activitySuggestions:  [],
                activitySearching:    false,
                workOrderSuggestions: [],
                workOrderSearching:   false
            });
            oFilterModel.setSizeLimit(10000);
            this.getView().setModel(oFilterModel, "filterSugg");

            // Load company codes for filter dropdown
            this._loadCompanyCodes();

            // Load allowed Bukrs for this user+role, then populate company filter
            this._loadAllowedBukrs();
        },

        /* =========================================================== */
        /* URL Parameters — reads from both ?query and #hash          */
        /* =========================================================== */
        _getUrlParams: function () {
            var oParams = {};

            // Try hash fragment first (SAP Fiori / Launchpad style: #...?email=x&role=y)
            try {
                var sHash = window.location.hash;
                if (sHash && sHash.indexOf("?") !== -1) {
                    sHash.split("?")[1].split("&").forEach(function (sPair) {
                        var aKV = sPair.split("=");
                        oParams[decodeURIComponent(aKV[0])] = decodeURIComponent(aKV[1] || "");
                    });
                }
            } catch (e) { /* ignore */ }

            // Also read from ?query string (plain URL style)
            try {
                var sQuery = window.location.search;
                if (sQuery) {
                    sQuery.substring(1).split("&").forEach(function (sPair) {
                        var aKV = sPair.split("=");
                        var sKey = decodeURIComponent(aKV[0]);
                        // Only set if not already found in hash
                        if (!oParams[sKey]) {
                            oParams[sKey] = decodeURIComponent(aKV[1] || "");
                        }
                    });
                }
            } catch (e) { /* ignore */ }

            return oParams;
        },

        /* =========================================================== */
        /* Load Company Codes (for filter dropdown)                    */
        /* =========================================================== */
        _loadCompanyCodes: function () {
            var that = this;
            fetch(BASE_URL + `${API.COMPANY_CODE}?$top=9999`, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
            .then(function (r) { return r.json(); })
            .then(function (oData) {
                var aResults = (oData && oData.d && oData.d.results) ? oData.d.results : [];
                that.getView().getModel("company").setProperty("/results", aResults);
            })
            .catch(function (err) { console.error("[Reports] Company codes load error:", err); });
        },

        /* =========================================================== */
        /* Load Allowed Bukrs from ZAPIT_BTP_AGR_51_SRV               */
        /* Called once on init. Stores result in this._allowedBukrs    */
        /* After load, also restricts the Company Code dropdown        */
        /* =========================================================== */
        _loadAllowedBukrs: function () {
            var that   = this;
            var sEmail = this._userEmail;
            var sRole  = this._currentRole;

            if (!sEmail || !sRole) {
                console.warn("[Reports] No email/role in URL — treating as Unauthorized");
                this._allowedBukrs = [];
                this.getView().getModel("view").setProperty("/isAuthorized", false);
                this.getView().getModel("view").setProperty("/authChecked", true);
                return;
            }

            var sUrl = BASE_URL
    + API.AUTHORIZATION
    + "?$filter=Email eq '" + sEmail + "' and BtpRoleName eq '" + sRole + "'";

            fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
            .then(function (r) { return r.json(); })
            .then(function (oData) {
                var aResults = (oData && oData.d && oData.d.results) ? oData.d.results : [];

                // Use Set to deduplicate Bukrs values
                var oBukrsSet = new Set();
                aResults.forEach(function (item) {
                    if (item.Bukrs && item.Bukrs.trim()) {
                        oBukrsSet.add(item.Bukrs.trim());
                    }
                });

                that._allowedBukrs = Array.from(oBukrsSet);

                // If no Bukrs returned → user is not authorized for this report
                var bAuthorized = that._allowedBukrs.length > 0;
                that.getView().getModel("view").setProperty("/isAuthorized", bAuthorized);
                that.getView().getModel("view").setProperty("/authChecked", true);

                if (!bAuthorized) {
                    console.warn("[Reports] No authorized Bukrs found — user is Unauthorized");
                    MessageBox.error(
                        "You are not authorized to access this report.\nPlease contact your system administrator.",
                        { title: "Unauthorized" }
                    );
                    return;
                }

                // Restrict company dropdown to only authorized Bukrs
                that._restrictCompanyDropdown(that._allowedBukrs);
                that._loadDepartments(that._allowedBukrs);
            })
            .catch(function (err) {
                console.error("[Reports] Allowed Bukrs load error:", err);
                // On API error — treat as unauthorized to be safe
                that._allowedBukrs = [];
                that.getView().getModel("view").setProperty("/isAuthorized", false);
                that.getView().getModel("view").setProperty("/authChecked", true);
                MessageBox.error(
                    "Authorization check failed. Please refresh and try again.",
                    { title: "Authorization Error" }
                );
            });
        },


        onCompanyChange: function () {

    var aSelectedBukrs = this._getMultiSelectKeys("rep_cb_company_code");

    // If nothing selected → use allowed Bukrs
    if (aSelectedBukrs.length === 0) {
        aSelectedBukrs = this._allowedBukrs || [];
    }

    this._loadDepartments(aSelectedBukrs);

    // clear department selection
    var oDept = this.byId("rep_cb_department");
    if (oDept) oDept.setSelectedKeys([]);
},

_buildDeptCompanyFilter: function (aBukrs, aDepartments) {

    var aParts = [];
    var that = this;

    var aDeptData = this.getView().getModel("department").getProperty("/results") || [];

    var map = {};
    aDeptData.forEach(function(d){
        map[d.kostl] = d.bukrs;
    });

    if (aDepartments.length > 0) {

        aDepartments.forEach(function (dept) {

            var bukrs = map[dept];

            if (bukrs) {
                aParts.push(
                    "((emp_cocode eq '" + bukrs + "' or EmpSuppl_no eq '" + bukrs + "') and cc_code eq '" + dept + "')"
                );
            }

        });

    } else if (aBukrs.length > 0) {

        aParts.push("(" + aBukrs.map(function (b) {
            return "emp_cocode eq '" + b + "' or EmpSuppl_no eq '" + b + "'";
        }).join(" or ") + ")");
    }

    return aParts.length ? "(" + aParts.join(" or ") + ")" : "";
},

        /**
         * Filters the company dropdown to show only allowed Bukrs.
         * If allowedBukrs is empty, shows all.
         */
        _restrictCompanyDropdown: function (aAllowedBukrs) {
            if (!aAllowedBukrs || aAllowedBukrs.length === 0) { return; }
            var oCompanyModel = this.getView().getModel("company");
            var aAll = oCompanyModel.getProperty("/results") || [];

            // If dropdown already loaded — filter it
            if (aAll.length > 0) {
                var aFiltered = aAll.filter(function (item) {
                    return aAllowedBukrs.indexOf(item.bukrs) !== -1;
                });
                oCompanyModel.setProperty("/results", aFiltered);
            } else {
                // Dropdown not yet loaded — re-fetch and filter
                var that = this;
                fetch(BASE_URL + `${API.COMPANY_CODE}?$top=9999`, {
                    headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
                })
                .then(function (r) { return r.json(); })
                .then(function (oData) {
                    var aResults = (oData && oData.d && oData.d.results) ? oData.d.results : [];
                    var aFiltered2 = aResults.filter(function (item) {
                        return aAllowedBukrs.indexOf(item.bukrs) !== -1;
                    });
                    that.getView().getModel("company").setProperty("/results", aFiltered2);
                })
                .catch(function (err) { console.error("[Reports] Company filter error:", err); });
            }
        },


        _loadDepartments: function (aBukrs) {

    var that = this;

    if (!aBukrs || aBukrs.length === 0) {
        this.getView().getModel("department").setProperty("/results", []);
        return;
    }

    var sBukrsFilter = aBukrs.map(function (b) {
        return "bukrs eq '" + b + "'";
    }).join(" or ");

    var sUrl = BASE_URL + API.DEPARTMENT +
        "?$filter=" + encodeURIComponent(sBukrsFilter);

    fetch(sUrl, {
        headers: {
            "Authorization": AUTH_HEADER,
            "Accept": "application/json"
        }
    })
    .then(function (r) { return r.json(); })
    .then(function (oData) {

    var aResults = (oData?.d?.results || []).map(function (item) {
        return {
            kostl: item.kostl,
            ltext: item.ltext,
            bukrs: item.bukrs
        };
    });

    that.getView().getModel("department").setProperty("/results", aResults);

})
    .catch(function (err) {
        console.error("Department load error:", err);
    });
},

        _formatDepartmentItem: function (sCode, sName) {
    return sCode + (sName ? " - " + sName : "");
},

        /* =========================================================== */
        /* Generic Search-As-You-Type (like ApproverDashboard)        */
        /* =========================================================== */
        _liveSearch: function (sTerm, sDebounceKey, sBusyProp, sSuggProp, fnFetch) {
            var that           = this;
            var oFilterModel   = this.getView().getModel("filterSugg");

            if (sTerm.length < MIN_SEARCH_CHARS) {
                oFilterModel.setProperty(sSuggProp, []);
                oFilterModel.setProperty(sBusyProp, false);
                if (this[sDebounceKey]) { clearTimeout(this[sDebounceKey]); }
                return;
            }

            if (this[sDebounceKey]) { clearTimeout(this[sDebounceKey]); }
            this[sDebounceKey] = setTimeout(function () {
                oFilterModel.setProperty(sBusyProp, true);
                oFilterModel.setProperty(sSuggProp, []);
                fnFetch(sTerm)
                    .then(function (aResults) {
                        oFilterModel.setProperty(sSuggProp, aResults);
                        oFilterModel.setProperty(sBusyProp, false);
                    })
                    .catch(function (err) {
                        console.error("Live search error:", err);
                        oFilterModel.setProperty(sBusyProp, false);
                    });
            }, DEBOUNCE_MS);
        },

        _onSuggestionSelect: function (oEvent, sInputId, sSuggProp, aSelectedKeysArr) {
            var oItem     = oEvent.getSource();
            var oCtx      = oItem.getBindingContext("filterSugg");
            if (!oCtx) { return; }

            var oSelected    = oCtx.getObject();
            var oFilterModel = this.getView().getModel("filterSugg");

            if (aSelectedKeysArr.indexOf(oSelected.key) !== -1) {
                oFilterModel.setProperty(sSuggProp, []);
                var oInputDup = this.byId(sInputId);
                if (oInputDup) { oInputDup.setValue(""); }
                return;
            }

            var oInput = this.byId(sInputId);
            if (oInput) {
                oInput.addToken(new sap.m.Token({ key: oSelected.key, text: oSelected.name }));
                oInput.setValue("");
            }

            aSelectedKeysArr.push(oSelected.key);
            oFilterModel.setProperty(sSuggProp, []);
        },

        _onTokenUpdate: function (oEvent, aSelectedKeysArr) {
            if (oEvent.getParameter("type") !== "removed") { return; }
            var aRemovedTokens = oEvent.getParameter("removedTokens") || [];
            aRemovedTokens.forEach(function (oToken) {
                var sKey = oToken.getKey();
                var idx  = aSelectedKeysArr.indexOf(sKey);
                if (idx > -1) { aSelectedKeysArr.splice(idx, 1); }
            });
        },

        /* ─── Project ─── */
        onProjectSearch: function (oEvent) {
            var sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(sTerm, "_projectDebounce", "/projectSearching", "/projectSuggestions", this._fetchProjectSuggestions.bind(this));
        },
        _fetchProjectSuggestions: function (sTerm) {
            var aSelected = this._selectedProjectKeys;
            var aBukrs = this._allowedBukrs || [];

var sBukrsFilter = "";
if (aBukrs.length > 0) {
    sBukrsFilter = "(" + aBukrs.map(function (b) {
        return "BUKRS eq '" + b + "'";
    }).join(" or ") + ")";
}

var sSearchFilter = "(startswith(pspid,'" + sTerm + "') or substringof('" + sTerm + "',post1))";

var sFilter = sBukrsFilter
    ? "(" + sBukrsFilter + " and " + sSearchFilter + ")"
    : sSearchFilter;
            var sUrl      = BASE_URL + API.PROJECT + "?$top=20&$filter=" + encodeURIComponent(sFilter) + "&$orderby=pspid asc";
            return fetch(sUrl, { headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" } })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    return (data && data.d && data.d.results ? data.d.results : [])
                        .filter(function (x) { return aSelected.indexOf(x.pspid) === -1; })
                        .map(function (x) { return { key: x.pspid, name: x.pspid + " - " + (x.post1 || "") }; });
                });
        },
        onProjectSuggestionSelect: function (oEvent) { this._onSuggestionSelect(oEvent, "rep_mi_project", "/projectSuggestions", this._selectedProjectKeys); },
        onProjectTokenUpdate:      function (oEvent) { this._onTokenUpdate(oEvent, this._selectedProjectKeys); },

        /* ─── WBS ─── */
        onWBSSearch: function (oEvent) {
            var sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(sTerm, "_wbsDebounce", "/wbsSearching", "/wbsSuggestions", this._fetchWBSSuggestions.bind(this));
        },
        _fetchWBSSuggestions: function (sTerm) {
            var aSelected = this._selectedWBSKeys;
           var sProjectFilter = "";

if (this._selectedProjectKeys.length > 0) {
    sProjectFilter = "(" + this._selectedProjectKeys.map(function (p) {
        return "pspid eq '" + p + "'";
    }).join(" or ") + ")";
}

var sSearchFilter = "(startswith(posid,'" + sTerm + "') or substringof('" + sTerm + "',post1_wbs))";

var sFilter = sProjectFilter
    ? "(" + sProjectFilter + " and " + sSearchFilter + ")"
    : sSearchFilter;
            var sUrl      = BASE_URL + API.WBS +"?$top=20&$filter=" + encodeURIComponent(sFilter) + "&$orderby=posid asc";
            return fetch(sUrl, { headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" } })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    return (data && data.d && data.d.results ? data.d.results : [])
                        .filter(function (x) { return aSelected.indexOf(x.posid) === -1; })
                        .map(function (x) { return { key: x.posid, name: x.posid + " - " + (x.post1_wbs || "") }; });
                });
        },
        onWBSSuggestionSelect: function (oEvent) { this._onSuggestionSelect(oEvent, "rep_mi_wbs", "/wbsSuggestions", this._selectedWBSKeys); },
        onWBSTokenUpdate:      function (oEvent) { this._onTokenUpdate(oEvent, this._selectedWBSKeys); },

        /* ─── Network ─── */
        onNetworkSearch: function (oEvent) {
            var sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(sTerm, "_networkDebounce", "/networkSearching", "/networkSuggestions", this._fetchNetworkSuggestions.bind(this));
        },
       _fetchNetworkSuggestions: function (sTerm) {

    var aSelected = this._selectedNetworkKeys;

    var sWbsFilter = "";

    if (this._selectedWBSKeys.length > 0) {
        sWbsFilter = "(" + this._selectedWBSKeys.map(function (w) {
            return "ktext eq '" + w + "'";
        }).join(" or ") + ")";
    }

    var sSearchFilter = "(startswith(aufnr,'" + sTerm + "') or substringof('" + sTerm + "',ktext))";

    var sFilter = sWbsFilter
        ? "(" + sWbsFilter + " and " + sSearchFilter + ")"
        : sSearchFilter;

    var sUrl = BASE_URL + API.NETWORK_BY_WBS +
        "?$top=20&$filter=" + encodeURIComponent(sFilter) +
        "&$orderby=aufnr asc";
            return fetch(sUrl, { headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" } })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    return (data && data.d && data.d.results ? data.d.results : [])
                        .filter(function (x) { return aSelected.indexOf(x.aufnr) === -1; })
                        .map(function (x) { return { key: x.aufnr, name: x.aufnr + " - " + (x.ktext || "") }; });
                });
        },
        onNetworkSuggestionSelect: function (oEvent) { this._onSuggestionSelect(oEvent, "rep_mi_network", "/networkSuggestions", this._selectedNetworkKeys); },
        onNetworkTokenUpdate:      function (oEvent) { this._onTokenUpdate(oEvent, this._selectedNetworkKeys); },

        /* ─── Activity ─── */
        onActivitySearch: function (oEvent) {
            var sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(sTerm, "_activityDebounce", "/activitySearching", "/activitySuggestions", this._fetchActivitySuggestions.bind(this));
        },
      _fetchActivitySuggestions: function (sTerm) {

    var aSelected = this._selectedActivityKeys;

    var sNetworkFilter = "";

    if (this._selectedNetworkKeys.length > 0) {
        sNetworkFilter = "(" + this._selectedNetworkKeys.map(function (n) {
            return "aufnr eq '" + n + "'";
        }).join(" or ") + ")";
    }

    var sSearchFilter = "(startswith(vornr,'" + sTerm + "') or substringof('" + sTerm + "',ltxa1))";

    var sFilter = sNetworkFilter
        ? "(" + sNetworkFilter + " and " + sSearchFilter + ")"
        : sSearchFilter;

    var sUrl = BASE_URL + API.ACTIVITY_BY_NETWORK +
        "?$top=20&$filter=" + encodeURIComponent(sFilter) +
        "&$orderby=vornr asc";
            return fetch(sUrl, { headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" } })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    return (data && data.d && data.d.results ? data.d.results : [])
                        .filter(function (x) { return aSelected.indexOf(x.vornr) === -1; })
                        .map(function (x) { return { key: x.vornr, name: x.vornr + " - " + (x.ltxa1 || "") }; });
                });
        },
        onActivitySuggestionSelect: function (oEvent) { this._onSuggestionSelect(oEvent, "rep_mi_activity", "/activitySuggestions", this._selectedActivityKeys); },
        onActivityTokenUpdate:      function (oEvent) { this._onTokenUpdate(oEvent, this._selectedActivityKeys); },

        /* ─── Work Order ─── */
        onWorkOrderSearch: function (oEvent) {
            var sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(sTerm, "_workOrderDebounce", "/workOrderSearching", "/workOrderSuggestions", this._fetchWorkOrderSuggestions.bind(this));
        },
        
_fetchWorkOrderSuggestions: function (sTerm) {

    var aSelected = this._selectedWorkOrderKeys;

    // Search condition only (ZAPI_JS_M_ORD_DD does not have BUKRS field)
    var sSearchFilter = "(startswith(aufnr,'" + sTerm + "') or substringof('" + sTerm + "',ktext))";

    // Build API URL
    var sUrl = BASE_URL + API.WORK_ORDER +
        "?$top=20&$filter=" + encodeURIComponent(sSearchFilter) +
        "&$orderby=aufnr asc";

    // Call API
    return fetch(sUrl, {
        headers: {
            "Authorization": AUTH_HEADER,
            "Accept": "application/json"
        }
    })
    .then(function (r) { return r.json(); })
    .then(function (data) {

        var aResults = (data && data.d && data.d.results) ? data.d.results : [];

        return aResults
            .filter(function (x) {
                return aSelected.indexOf(x.aufnr) === -1;
            })
            .map(function (x) {
                return {
                    key: x.aufnr,
                    name: x.aufnr + " - " + (x.ktext || "")
                };
            });

    });

},
        onWorkOrderSuggestionSelect: function (oEvent) { this._onSuggestionSelect(oEvent, "rep_mi_workorder", "/workOrderSuggestions", this._selectedWorkOrderKeys); },
        onWorkOrderTokenUpdate:      function (oEvent) { this._onTokenUpdate(oEvent, this._selectedWorkOrderKeys); },

        /* ─── Clear MultiInput helper ─── */
        _clearMultiInput: function (sInputId, sSuggProp, sBusyProp, aKeysArr, sDebounceKey) {
            if (this[sDebounceKey]) { clearTimeout(this[sDebounceKey]); }
            aKeysArr.length = 0;
            var oFilterModel = this.getView().getModel("filterSugg");
            oFilterModel.setProperty(sSuggProp, []);
            oFilterModel.setProperty(sBusyProp, false);
            var oInput = this.byId(sInputId);
            if (oInput) { oInput.removeAllTokens(); oInput.setValue(""); }
        },

        /* =========================================================== */
        /* Build OData $filter — single source of truth                */
        /* =========================================================== */
        _buildFilterString: function () {
            var aParts = [];

            // ── 0. ALWAYS FIRST: Allowed Bukrs filter (from ZAPIT_BTP_AGR_51_SRV) ──
            var aAllowedBukrs = this._allowedBukrs;
            var aDepartments = this._getMultiSelectKeys("rep_cb_department");

if ((!aDepartments || aDepartments.length === 0) && aAllowedBukrs && aAllowedBukrs.length > 0) {
    aParts.push("("
        + aAllowedBukrs.map(function (v) {
            return "(emp_cocode eq '" + v + "' or EmpSuppl_no eq '" + v + "')";
        }).join(" or ")
        + ")");
}

            // ── 1. Report 01 — Allocation filter (replaces role baseFilter entirely) ──
            if (this._currentRole === "PAX_JS_REPORT_JS_01") {
                var oAllocCtrl = this.byId("rep_cb_allocation");
                var sAlloc     = oAllocCtrl ? (oAllocCtrl.getSelectedKey ? oAllocCtrl.getSelectedKey() : "") : "";

                if (!sAlloc || sAlloc === "All") {
                    // Default: blank OR NALL OR PAR (blank treated as NALL)
                    aParts.push("(allocation eq '' or allocation eq 'NALL' or allocation eq 'PAR')");
                } else if (sAlloc === "NALL") {
                    // Not Allocated = explicit NALL or blank
                    aParts.push("(allocation eq ' ')");
                } else if (sAlloc === "PAR") {
                    // Partially Allocated
                    aParts.push("(allocation eq 'PAR')");
                } else if (sAlloc === "FULL") {
                    // Fully Allocated
                    aParts.push("(allocation eq 'FULL')");
                }

                

                var aBukrs01 = this._getMultiSelectKeys("rep_cb_company_code");
if (aBukrs01.length === 0) aBukrs01 = this._allowedBukrs || [];

var aDept01 = this._getMultiSelectKeys("rep_cb_department");

var sDeptFilter01 = this._buildDeptCompanyFilter(aBukrs01, aDept01);

if (sDeptFilter01) {
    aParts.push(sDeptFilter01);
} else {
    aParts.push("("
        + aBukrs01.map(function (v) {
            return "(emp_cocode eq '" + v + "' or EmpSuppl_no eq '" + v + "')";
        }).join(" or ")
        + ")");
}

               // ── Clock Date Range ──
                var sClockDateFilter01 = this._buildClockDateFilter();
                if (sClockDateFilter01) {
                    aParts.push(sClockDateFilter01);
                }

                var sFilter01 = aParts.join(" and ");
                return sFilter01;
            }

            // ── 1. Role base filter (for all other reports) ──
            if (this._roleConfig && this._roleConfig.baseFilter) {
                aParts.push("(" + this._roleConfig.baseFilter + ")");
            }

            // ── 2. Status filter — overrides/narrows base for reports that allow it ──
            var oStatusCtrl = this.byId("rep_cb_status");
           if (oStatusCtrl && this._roleConfig.showStatusFilter) {

    var sStatus = oStatusCtrl.getSelectedKey ? oStatusCtrl.getSelectedKey() : "";

    // Keep Bukrs only
    var aBukrsPart = aParts.slice(0, aAllowedBukrs && aAllowedBukrs.length > 0 ? 1 : 0);
    aParts = aBukrsPart;

    if (sStatus && sStatus !== "All") {

        if (this._currentRole === "PAX_JS_REPORT_JS_09") {
            aParts.push("JsSap_status eq '" + sStatus + "'");
        } else {
            aParts.push(this._normalizeStatus(sStatus));
        }

    } else {

        // Build OR condition from dropdown statusOptions
        var aStatuses = (this._roleConfig.statusOptions || []).map(function (o) {
            return o.key;
        });

        if (aStatuses.length > 0) {

            var sField = (this._currentRole === "PAX_JS_REPORT_JS_09")
                ? "JsSap_status"
                : "JsStatus_js";

            aParts.push("(" + aStatuses.map(function (s) {
                if (s.toLowerCase() === "draft") {
    return "(JsStatus_js eq 'Draft' or JsStatus_js eq 'DRAFT')";
}
return sField + " eq '" + s + "'";
            }).join(" or ") + ")");
        }
    }
}

var aBukrs = this._getMultiSelectKeys("rep_cb_company_code");
if (aBukrs.length === 0) aBukrs = this._allowedBukrs || [];

var aDepartments = this._getMultiSelectKeys("rep_cb_department");

var sDeptFilter = this._buildDeptCompanyFilter(aBukrs, aDepartments);

if (sDeptFilter) {
    aParts.push(sDeptFilter);
}

           

            

            // ── 4. Project ──
            if (this._selectedProjectKeys.length > 0) {
                aParts.push("(" + this._selectedProjectKeys.map(function (v) { return "JsProj_no eq '" + v + "'"; }).join(" or ") + ")");
            }

            // ── 5. WBS ──
            if (this._selectedWBSKeys.length > 0) {
                aParts.push("(" + this._selectedWBSKeys.map(function (v) { return "JsWbs_no eq '" + v + "'"; }).join(" or ") + ")");
            }

            // ── 6. Network ──
            if (this._selectedNetworkKeys.length > 0) {
                aParts.push("(" + this._selectedNetworkKeys.map(function (v) { return "JsNetwork_no eq '" + v + "'"; }).join(" or ") + ")");
            }

            // ── 7. Activity ──
            if (this._selectedActivityKeys.length > 0) {
                aParts.push("(" + this._selectedActivityKeys.map(function (v) { return "JsActivity_no eq '" + v + "'"; }).join(" or ") + ")");
            }

            // ── 8. Work Order ──
            if (this._selectedWorkOrderKeys.length > 0) {
                aParts.push("(" + this._selectedWorkOrderKeys.map(function (v) { return "JsWorkorder_no eq '" + v + "'"; }).join(" or ") + ")");
            }

           // ── Clock Date Range ──
            var sClockDateFilter = this._buildClockDateFilter();
            if (sClockDateFilter) {
                aParts.push(sClockDateFilter);
            }

            var sFilter = aParts.join(" and ");
            return sFilter;
        },

        _buildClockDateFilter: function () {
    var aParts = [];

    var oFrom = this.byId("rep_dp_from_date");
    var oTo   = this.byId("rep_dp_to_date");

    var sFrom = oFrom ? oFrom.getValue() : ""; // yyyy-MM-dd
    var sTo   = oTo   ? oTo.getValue()   : ""; // yyyy-MM-dd

    if (sFrom) {
        aParts.push("clock_date ge datetime'" + sFrom + "T00:00:00'");
    }
    if (sTo) {
        aParts.push("clock_date le datetime'" + sTo + "T23:59:59'");
    }

    return aParts.length ? "(" + aParts.join(" and ") + ")" : "";
},

        _getMultiSelectKeys: function (sId) {
            var oCtrl = this.byId(sId);
            if (!oCtrl) { return []; }
            if (typeof oCtrl.getSelectedKeys === "function") { return oCtrl.getSelectedKeys() || []; }
            if (typeof oCtrl.getSelectedKey  === "function") {
                var sKey = oCtrl.getSelectedKey();
                return sKey ? [sKey] : [];
            }
            return [];
        },

       _loadTimesheetCountThenPage: function (bResetToPage1) {

    var that = this;

    var sFilter = this._buildTimesheetFilter();

    var sUrl = BASE_URL + API.TIMESHEET + "?$count=true&$filter=" + encodeURIComponent(sFilter);

    fetch(sUrl, {
        headers: {
            "Authorization": AUTH_HEADER,
            "Accept": "application/json"
        }
    })
    .then(function(res){ return res.json(); })
    .then(function(data){

        var iTotal = parseInt(data.count || (data.d && data.d.__count) || 0, 10);

        var oPagModel = that.getView().getModel("pagination");

        var iPerPage = oPagModel.getProperty("/itemsPerPage");

        var iPages = Math.max(1, Math.ceil(iTotal / iPerPage));

        oPagModel.setProperty("/totalItems", iTotal);
        oPagModel.setProperty("/totalPages", iPages);

        if (bResetToPage1) {
            oPagModel.setProperty("/currentPage", 1);
        }

        var iPage = oPagModel.getProperty("/currentPage");

        that._fetchTimesheetPage(sFilter, iPage, iPerPage);

    });

},

_buildTimesheetFilter: function () {

    var aParts = [];

    var aBukrs = this._getMultiSelectKeys("rep_cb_company_code");
    if (aBukrs.length === 0) aBukrs = this._allowedBukrs || [];

    var aDepartments = this._getMultiSelectKeys("rep_cb_department");

    // Only remove RSC when department filter is applied
    var bDeptFilterApplied = aDepartments.length > 0;

    if (bDeptFilterApplied) {

        // Department selected — filter normal companies by emp_cocode + cc_code, NO RSC
        var aDeptData = this.getView().getModel("department").getProperty("/results") || [];
        var map = {};
        aDeptData.forEach(function (d) { map[d.kostl] = d.bukrs; });

        var aDeptParts = [];
        aDepartments.forEach(function (dept) {
            var bukrs = map[dept];
            if (bukrs) {
                aDeptParts.push("(emp_cocode eq '" + bukrs + "' and cc_code eq '" + dept + "')");
            }
        });

        if (aDeptParts.length > 0) {
            aParts.push("(" + aDeptParts.join(" or ") + ")");
        }

    } else {

        // No department — company-level filter + always include RSC
        var sCompanyFilter = "";
        if (aBukrs.length > 0) {
            sCompanyFilter = "(" + aBukrs.map(function (b) {
                return "emp_cocode eq '" + b + "'";
            }).join(" or ") + ")";
        }

        if (sCompanyFilter) {
            aParts.push("(" + sCompanyFilter + " or emp_cocode eq 'RSC')");
        } else {
            aParts.push("emp_cocode eq 'RSC'");
        }
    }

    // Allocation logic
    var oAllocCtrl = this.byId("rep_cb_allocation");
    var sAlloc = oAllocCtrl ? oAllocCtrl.getSelectedKey() : "";

    if (sAlloc === "NALL") {
        aParts.push("(allocation eq '' or allocation eq 'NALL')");
    }

    // Clock Date Range
    var sClockDateFilter = this._buildClockDateFilter();
    if (sClockDateFilter) {
        aParts.push(sClockDateFilter);
    }

    return aParts.join(" and ");
},


_fetchTimesheetPage: function (sFilter, iPage, iPerPage) {

    var that = this;

    var iSkip = (iPage - 1) * iPerPage;

    var sUrl = BASE_URL + API.TIMESHEET
        + "?$filter=" + encodeURIComponent(sFilter)
        + "&$orderby=clock_date desc"
        + "&$skip=" + iSkip
        + "&$top=" + iPerPage;

    fetch(sUrl, {
        headers: {
            "Authorization": AUTH_HEADER,
            "Accept": "application/json"
        }
    })
    .then(function(res){ return res.json(); })
    .then(function(data){

        var aResults = data?.d?.results || [];

        var aFormatted = that._formatTimesheetRecords(aResults);

        that.getView().getModel().setProperty("/tableRecords", aFormatted);
        that.getView().getModel("view").setProperty("/dataLoaded", true);
        that.getView().getModel("view").setProperty("/busy", false);
        that.getView().getModel("view").setProperty("/isTimesheetData", true); 

    })
    .catch(function(err){

        console.error("Timesheet API error:", err);

        that.getView().getModel("view").setProperty("/busy", false);
        that.getView().getModel("view").setProperty("/isTimesheetData", false);

        MessageToast.show("Failed to load Timesheet data.");

    });

},


        
     

_formatTimesheetRecords: function (aResults) {
    var that = this;
    var oPag = this.getView().getModel("pagination");
    var iCurrentPage = oPag.getProperty("/currentPage");
    var iItemsPerPage = parseInt(oPag.getProperty("/itemsPerPage"), 10);
    var iOffset = (iCurrentPage - 1) * iItemsPerPage;

    return aResults.map(function (item, idx) {

        var bIsRSC = item.emp_cocode === "RSC";

        var sCompanyCode = bIsRSC
            ? (item.subcon_code || item.emp_cocode || "")
            : (item.emp_cocode || "");

        var sCompanyDesc = bIsRSC
            ? (item.subcon_name || item.emp_comp_name || "")
            : (item.emp_comp_name || "");

        return {
            _idx: iOffset + idx,

            EmpEmp_no:         item.emp_no         || "",
            EmpEmp_name:       item.emp_name        || "",
            EmpCc_code:        item.cc_code         || "",  // ← always actual cc_code (Cost Centre)
            EmpSkill_set_code: item.skill_set_code  || "",

            emp_cocode:        sCompanyCode,               // ← Company Code column
            EmpEmp_comp_name:  sCompanyDesc,               // ← Company Desc column

            EmpDivision_code: "",
            EmpDivision_name: "",

            EmpDept_code: item.dept_code || "",
            EmpDept_name: item.dept_name || "",

            EmpSec_code: "",
            EmpSec_name: "",

            allocation:        item.allocation || "",
            _allocationLabel:  that.formatAllocationLabel(item.allocation || ""),

            day_js:      item.day_js  || "",
            clock_date:  that._formatODataDate(item.clock_date),
            time_in:     item.time_in  || "",
            time_out:    item.time_out || "",
            JsStatus_js: item.JsStatus_js || ""
        };
    });
},


        _loadCountThenPage: function (bResetToPage1) {

    var that = this;

    // Wait until authorization (Bukrs) is loaded
    if (this._allowedBukrs === null) {
        setTimeout(function () {
            that._loadCountThenPage(bResetToPage1);
        }, 300);
        return;
    }

    var oAllocCtrl = this.byId("rep_cb_allocation");
    var sAlloc = oAllocCtrl ? oAllocCtrl.getSelectedKey() : "";

    var oViewModel = this.getView().getModel("view");
    var oPagModel  = this.getView().getModel("pagination");

    oViewModel.setProperty("/busy", true);
    oViewModel.setProperty("/dataLoaded", false);

    var iItemsPerPage = parseInt(oPagModel.getProperty("/itemsPerPage"), 10);

    /* ===========================================================
       TIMESHEET API (Report 01 when Allocation = ALL / NALL)
    =========================================================== */

    if (this._currentRole === "PAX_JS_REPORT_JS_01" && (sAlloc === "NALL" || sAlloc === "All")) {

        var sFilter = this._buildTimesheetFilter();

        var sCountUrl = BASE_URL + API.TIMESHEET + "?$count=true";
        if (sFilter) {
            sCountUrl += "&$filter=" + encodeURIComponent(sFilter);
        }

        fetch(sCountUrl, {
            headers: {
                "Authorization": AUTH_HEADER,
                "Accept": "application/json"
            }
        })
        .then(function (res) { return res.json(); })
        .then(function (data) {

            var iTotalItems = parseInt(
                data.count !== undefined ? data.count :
                (data.d && data.d.__count ? data.d.__count : 0),
                10
            ) || 0;

            var iTotalPages = Math.max(1, Math.ceil(iTotalItems / iItemsPerPage));

            oPagModel.setProperty("/totalItems", iTotalItems);
            oPagModel.setProperty("/totalPages", iTotalPages);
            oViewModel.setProperty("/recordCount", iTotalItems); 

            if (bResetToPage1) {
                oPagModel.setProperty("/currentPage", 1);
            } else {
                var iCurrent = oPagModel.getProperty("/currentPage");
                if (iCurrent > iTotalPages) {
                    oPagModel.setProperty("/currentPage", iTotalPages);
                }
            }

            var iCurrentPage = oPagModel.getProperty("/currentPage");

            return that._fetchTimesheetPage(sFilter, iCurrentPage, iItemsPerPage);

        })
        .catch(function (err) {
            console.error("Timesheet count error:", err);
            oViewModel.setProperty("/busy", false);
            MessageToast.show("Failed to load Timesheet data.");
        });

        return;
    }

    /* ===========================================================
       JOBSHEET API (All other cases)
    =========================================================== */

    var sFilter = this._buildFilterString();

    var sCountUrl = REPORTS_URL + "?$count=true";
    if (sFilter) {
        sCountUrl += "&$filter=" + encodeURIComponent(sFilter);
    }

    fetch(sCountUrl, {
        headers: {
            "Authorization": AUTH_HEADER,
            "Accept": "application/json"
        }
    })
    .then(function (res) { return res.json(); })
    .then(function (data) {

        var iTotalItems = parseInt(
            data.count !== undefined ? data.count :
            (data.d && data.d.__count ? data.d.__count : 0),
            10
        ) || 0;

        var iTotalPages = Math.max(1, Math.ceil(iTotalItems / iItemsPerPage));

        oPagModel.setProperty("/totalItems", iTotalItems);
        oPagModel.setProperty("/totalPages", iTotalPages);

        oViewModel.setProperty("/recordCount", iTotalItems);

        if (bResetToPage1) {
            oPagModel.setProperty("/currentPage", 1);
        } else {
            var iCurrent = oPagModel.getProperty("/currentPage");
            if (iCurrent > iTotalPages) {
                oPagModel.setProperty("/currentPage", iTotalPages);
            }
        }

        var iCurrentPage = oPagModel.getProperty("/currentPage");

        return that._fetchPage(sFilter, iCurrentPage, iItemsPerPage);

    })
    .catch(function (err) {
        console.error("[Reports] Count fetch failed:", err);
        oViewModel.setProperty("/busy", false);
        MessageToast.show("Failed to load record count. Please try again.");
    });

},

        /* =========================================================== */
        /* STEP 2 — Fetch one page with $top / $skip                   */
        /* =========================================================== */
        _fetchPage: function (sFilter, iCurrentPage, iItemsPerPage) {
            var that  = this;
            var iSkip = (iCurrentPage - 1) * iItemsPerPage;

            var sUrl = REPORTS_URL + "?$top=" + iItemsPerPage + "&$skip=" + iSkip;
            if (sFilter) { sUrl += "&$filter=" + encodeURIComponent(sFilter); }

            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
            .then(function (res) { return res.json(); })
            .then(function (oData) {
                var aResults   = (oData && oData.d && oData.d.results) ? oData.d.results : [];
                var aFormatted = that._formatRecords(aResults);

                that.getView().getModel().setProperty("/tableRecords", aFormatted);
                that.getView().getModel("view").setProperty("/dataLoaded", true);
                that.getView().getModel("view").setProperty("/busy", false);
                that.getView().getModel("view").setProperty("/isTimesheetData", false);
            })
            .catch(function (err) {
                console.error("[Reports] Page fetch failed:", err);
                that.getView().getModel("view").setProperty("/busy", false);
                MessageToast.show("Failed to load data. Please try again.");
            });
        },

        _fetchCurrentPage: function () {

    var oPagModel = this.getView().getModel("pagination");
    var iCurrentPage = oPagModel.getProperty("/currentPage");
    var iItemsPerPage = parseInt(oPagModel.getProperty("/itemsPerPage"), 10);

    var oAllocCtrl = this.byId("rep_cb_allocation");
    var sAlloc = oAllocCtrl ? oAllocCtrl.getSelectedKey() : "";

    if (this._currentRole === "PAX_JS_REPORT_JS_01" && (sAlloc === "NALL" || sAlloc === "All")) {

        var sFilter = this._buildTimesheetFilter();

        this._fetchTimesheetPage(sFilter, iCurrentPage, iItemsPerPage);

    } else {

        var sFilter = this._buildFilterString();

        this._fetchPage(sFilter, iCurrentPage, iItemsPerPage);

    }

},

        /* =========================================================== */
        /* Format raw API records into view-ready objects              */
        /* =========================================================== */
        _formatRecords: function (aResults) {
    var that = this;
    var oPag = this.getView().getModel("pagination");
    var iCurrentPage = oPag.getProperty("/currentPage");
    var iItemsPerPage = parseInt(oPag.getProperty("/itemsPerPage"), 10);
    var iOffset = (iCurrentPage - 1) * iItemsPerPage;

    return aResults.map(function (item, idx) {

                // OT values from Js fields (jobsheet level)
               var jsOt1_0       = parseFloat(item.JsOt1_0)      || 0;
var jsOt1_5       = parseFloat(item.JsOt1_5)      || 0;
var jsOt1_5Calc   = parseFloat(item.JsOt1_5Calc)  || 0;
var jsOt2_0       = parseFloat(item.JsOt2_0)      || 0;
var jsOt2_0Calc   = parseFloat(item.JsOt2_0Calc)  || 0;
var jsOt3_0       = parseFloat(item.JsOt3_0)      || 0;
var jsOt3_0Calc   = parseFloat(item.JsOt3_0Calc)  || 0;
var jsOt4_0       = parseFloat(item.JsOt4_0)      || 0;
var jsOt4_0Calc   = parseFloat(item.JsOt4_0Calc)  || 0;
var jsTotalOT     = jsOt1_5Calc + jsOt2_0Calc + jsOt3_0Calc + jsOt4_0Calc;
var jsTotalOTRaw  = jsOt1_5 + jsOt2_0 + jsOt3_0 + jsOt4_0;
var jsNormalHrs   = parseFloat(item.JsNormal_hrs)   || 0;
var jsMhrPostHrs  = parseFloat(item.JsMhr_post_hrs) || 0;
var jsOtHrsNonOt  = parseFloat(item.ot_hrs_non_ot)  || 0;
var jsTotalOTCalc = jsOt1_5Calc + jsOt2_0Calc + jsOt3_0Calc + jsOt4_0Calc;

// Apply negative sign for Approved / Revapprove status
var sJsStatus = (item.JsStatus_js || "").toLowerCase();
var bNegate = (sJsStatus === "reversed" || sJsStatus === "revapprove");
function negIf(v) { return (bNegate && v > 0) ? -v : v; }

                var isApproved    = (item.JsStatus_js || "").toLowerCase() === "approved";

                // Approver split
                var aApprovers   = (item.JsApprover_name || "").split(",");
                var approver1    = (aApprovers[0] || "").trim();
                var altApprover1 = (aApprovers[1] || "").trim();

                // Approved date / time split
                var sApprovedDate = that._formatODataDate(item.JsApproved_date);
                var sApprovedTime = "";
                if (item.JsApproved_date && item.JsApproved_date.indexOf("/Date(") !== -1) {
                    var iMs       = parseInt(item.JsApproved_date.match(/\d+/)[0], 10);
                    var oApprDate = new Date(iMs);
                    sApprovedTime = String(oApprDate.getHours()).padStart(2, "0") + ":"
                        + String(oApprDate.getMinutes()).padStart(2, "0") + ":"
                        + String(oApprDate.getSeconds()).padStart(2, "0");
                }

                // RSC subcontractor logic — same as _formatTimesheetRecords
var sEmpNo = item.EmpEmp_no || item.emp_no || "";
var bIsRSC = sEmpNo.toUpperCase().startsWith("C");

var sCompanyCode = bIsRSC
    ? (item.subcon_code || item.emp_cocode || "")
    : (item.emp_cocode || "");

var sCompanyDesc = bIsRSC
    ? (item.subcon_name || item.emp_comp_name || "")
    : (item.EmpEmp_comp_name || item.emp_comp_name || "");

return {
    _idx: iOffset + idx,

    // ── Timesheet / employee fields ──
    emp_no:            item.emp_no            || "",
    emp_name:          item.emp_name          || "",
    emp_cardnum:       item.emp_cardnum        || "",
    emp_cocode:        sCompanyCode,           // ← RSC-aware
    emp_comp_name:     item.emp_comp_name      || "",
                    skill_set_code:    item.skill_set_code     || "",
                    dept_code:         item.dept_code          || "",
                    dept_name:         item.dept_name          || "",
                    cc_code:           item.cc_code            || "",
                    cost_center_nm:    item.cost_center_nm     || "",
                    day_js:            item.day_js             || "",
                    time_in:           item.time_in            || "",
                    time_out:          item.time_out           || "",
                   allocation:        item.allocation         || "",
                    _allocationLabel:  that.formatAllocationLabel(item.allocation || ""),
                    normal_hrs:        parseFloat(item.normal_hrs)     || 0,
                    clock_date:        that._formatODataDate(item.clock_date),
                    ApprovedBy: item.JsAppBy || "",
ApprovedDate: that._formatODataDate(item.JsAppDate),
ApprovedTime: item.JsAppTime || "",

                    // ── Emp expanded ──
                    EmpDivision_code:  item.EmpDivision_code   || "",
                    EmpDivision_name:  item.EmpDivision_name   || "",
                    EmpSec_code:       item.EmpSec_code        || "",
                    EmpSec_name:       item.EmpSec_name        || "",
                    EmpCategory_code:  item.EmpCategory_code   || "",
                    EmpCategory_name:  item.EmpCategory_name   || "",
                    EmpCc_code:        item.EmpCc_code         || "",
                    EmpCc_name:        item.EmpCc_name         || "",
                    EmpEmp_no:         item.EmpEmp_no          || "",
                    EmpEmp_name:       item.EmpEmp_name        || "",
                    EmpEmp_comp_name:  sCompanyDesc, 
                    EmpDept_code:      item.EmpDept_code       || "",
                    EmpDept_name:      item.EmpDept_name       || "",
                    EmpSkill_set_code: item.EmpSkill_set_code  || "",

                    // ── Jobsheet ──
                    JsJobs_no:         item.JsJobs_no          || "",
                    JsStatus_js:       item.JsStatus_js        || "",
                    JsSap_status:      item.JsSap_status       || "",
                    JsSap_doc:         item.JsSap_doc          || "",
                    JsProj_no:         item.JsProj_no          || "",
JsProj_desc:       item.JsProj_desc        || "",

JsWbs_no:          item.JsWbs_no           || "",
JsWbs_desc:        item.JsWbs_desc         || "",

JsNetwork_no:      item.JsNetwork_no       || "",

JsActivity_no:     item.JsActivity_no      || "",
JsActivity_desc:   item.JsActivity_desc    || "",

JsWorkorder_no:    item.JsWorkorder_no     || "",
JsWorkorder_desc:  item.JsWorkorder_desc   || "",
                    JsApprover_name:   item.JsApprover_name    || "",
                    JsReason:          item.JsReason           || "",
                    JsPo_number:       item.JsPo_number        || "",
                    JsTimefrom:        item.JsTimefrom         || "",
                    JsTimeto:          item.JsTimeto           || "",
                    JsNormal_hrs:      negIf(parseFloat(item.JsNormal_hrs)   || 0),
                    JsDuration_hrs:    item.JsDuration_hrs     || "0.00",

                    // OT raw (Js = jobsheet level)
                    JsOt1_0:           negIf(parseFloat(item.JsOt1_0)       || 0),
JsOt1_5:           negIf(parseFloat(item.JsOt1_5)       || 0),
JsOt1_5Calc:       negIf(parseFloat(item.JsOt1_5Calc)   || 0),
JsOt2_0:           negIf(parseFloat(item.JsOt2_0)       || 0),
JsOt2_0Calc:       negIf(parseFloat(item.JsOt2_0Calc)   || 0),
JsOt3_0:           negIf(parseFloat(item.JsOt3_0)       || 0),
JsOt3_0Calc:       negIf(parseFloat(item.JsOt3_0Calc)   || 0),
JsOt4_0:           negIf(parseFloat(item.JsOt4_0)       || 0),
ot_hrs_non_ot:     negIf(parseFloat(item.ot_hrs_non_ot) || 0),
JsOt4_0Calc:       negIf(parseFloat(item.JsOt4_0Calc)   || 0),
JsMhr_post_hrs:    negIf(parseFloat(item.JsMhr_post_hrs) || 0),
JsTotalOt:         negIf(parseFloat(item.JsTotalOt)      || 0),
                    

                    // Dates
                    JsJs_date:         that._formatODataDate(item.JsJs_date),
                    JsTs_date:         that._formatODataDate(item.JsTs_date),
                    JsApproved_date:   sApprovedDate,

                    // ── Computed ──
                  _totalOT:          negIf(jsTotalOT),
_totalOTRaw:       negIf(jsTotalOTRaw),
_totalOTCalc:      negIf(jsTotalOTCalc),
_psap_ot1_0:       negIf(jsOt1_0),
_psap_ot1_5:       negIf(jsOt1_5Calc),
_psap_ot2_0:       negIf(jsOt2_0Calc),
_psap_ot3_0:       negIf(jsOt3_0Calc),
_psap_ot4_0:       negIf(jsOt4_0Calc),
_psap_totalOT:     negIf(jsTotalOTCalc),
                    _postToSap:        isApproved ? "Yes" : "No",
                    _approver1:        approver1,
                    _altApprover1:     altApprover1,
                    _approvedTime:     sApprovedTime,
                    _sapStatusLabel:   item.JsSap_status || ""
                };
            });
        },

        /* =========================================================== */
        /* Filter Apply / Clear                                        */
        /* =========================================================== */
        onApplyFilter: function () {
            // Block if authorization check is still running
            if (this._allowedBukrs === null) {
                MessageToast.show("Authorization check in progress, please wait...");
                return;
            }

            // Block if user is not authorized (no Bukrs returned)
            if (!this._allowedBukrs || this._allowedBukrs.length === 0) {
                MessageBox.error(
                    "You are not authorized to access this report.\nPlease contact your system administrator.",
                    { title: "Unauthorized" }
                );
                return;
            }

            this._loadCountThenPage(true);
        },

        _normalizeStatus: function (sStatus) {
    if (!sStatus) return sStatus;

    if (sStatus.toLowerCase() === "draft") {
        return "(JsStatus_js eq 'Draft' or JsStatus_js eq 'DRAFT')";
    }

    return "JsStatus_js eq '" + sStatus + "'";
},

        onClearFilter: function () {
            // Clear company code
            var oCC = this.getView().byId("rep_cb_company_code");
            if (oCC && typeof oCC.setSelectedKeys === "function") { oCC.setSelectedKeys([]); }

            // Clear date pickers
            var oFromDp = this.getView().byId("rep_dp_from_date");
            if (oFromDp) { oFromDp.setValue(""); }
            var oToDp = this.getView().byId("rep_dp_to_date");
            if (oToDp) { oToDp.setValue(""); }

            // Clear department
var oDept = this.getView().byId("rep_cb_department");
if (oDept && typeof oDept.setSelectedKeys === "function") {
    oDept.setSelectedKeys([]);
}

            // Clear status (for reports that have it)
            var oStatus = this.getView().byId("rep_cb_status");
            if (oStatus && typeof oStatus.setSelectedKey === "function") { oStatus.setSelectedKey("All"); }

            // Clear allocation dropdown (for Report 01)
            var oAlloc = this.getView().byId("rep_cb_allocation");
            if (oAlloc && typeof oAlloc.setSelectedKey === "function") { oAlloc.setSelectedKey("All"); }

            // Clear all token-based multi-inputs
            this._clearMultiInput("rep_mi_project",   "/projectSuggestions",   "/projectSearching",   this._selectedProjectKeys,   "_projectDebounce");
            this._clearMultiInput("rep_mi_wbs",       "/wbsSuggestions",       "/wbsSearching",       this._selectedWBSKeys,       "_wbsDebounce");
            this._clearMultiInput("rep_mi_network",   "/networkSuggestions",   "/networkSearching",   this._selectedNetworkKeys,   "_networkDebounce");
            this._clearMultiInput("rep_mi_activity",  "/activitySuggestions",  "/activitySearching",  this._selectedActivityKeys,  "_activityDebounce");
            this._clearMultiInput("rep_mi_workorder", "/workOrderSuggestions", "/workOrderSearching", this._selectedWorkOrderKeys, "_workOrderDebounce");

            this._activeFilters = null;

            this.getView().getModel().setProperty("/tableRecords", []);
            this.getView().getModel("view").setProperty("/dataLoaded", false);
            this.getView().getModel("view").setProperty("/recordCount", 0);
            this.getView().getModel("pagination").setData({
                currentPage: 1, itemsPerPage: 10, totalPages: 0, totalItems: 0
            });

            MessageToast.show("Filters cleared");
        },

        /* =========================================================== */
        /* Pagination handlers                                         */
        /* =========================================================== */
       onItemsPerPageChange: function (oEvent) {

    var iPerPage = parseInt(oEvent.getParameter("selectedItem").getKey(), 10);

    var oPag = this.getView().getModel("pagination");

    oPag.setProperty("/itemsPerPage", iPerPage);
    oPag.setProperty("/currentPage", 1);

    this._loadCountThenPage(true);

},

        onFirstPage: function () {
            this.getView().getModel("pagination").setProperty("/currentPage", 1);
            this._fetchCurrentPage();
        },

        onPreviousPage: function () {
            var oPag = this.getView().getModel("pagination");
            var iCur = oPag.getProperty("/currentPage");
            if (iCur > 1) { oPag.setProperty("/currentPage", iCur - 1); this._fetchCurrentPage(); }
        },

        onNextPage: function () {

    var oPag = this.getView().getModel("pagination");
    var iPage = oPag.getProperty("/currentPage");
    var iTotal = oPag.getProperty("/totalPages");

    if (iPage < iTotal) {

        oPag.setProperty("/currentPage", iPage + 1);

        this._fetchCurrentPage();

    }

},

        onLastPage: function () {
            var oPag = this.getView().getModel("pagination");
            oPag.setProperty("/currentPage", oPag.getProperty("/totalPages"));
            this._fetchCurrentPage();
        },

        onPageNumberChange: function (oEvent) {
            var oPag   = this.getView().getModel("pagination");
            var iNew   = parseInt(oEvent.getParameter("value"), 10);
            var iTotal = oPag.getProperty("/totalPages");
            if (isNaN(iNew) || iNew < 1) { iNew = 1; } else if (iNew > iTotal) { iNew = iTotal; }
            oPag.setProperty("/currentPage", iNew);
            this._fetchCurrentPage();
        },

        /* =========================================================== */
        /* Refresh                                                     */
        /* =========================================================== */
        onRefreshData: function () {
            if (this.getView().getModel("view").getProperty("/dataLoaded")) {
                this._fetchCurrentPage();
                MessageToast.show("Refreshing data...");
            } else {
                MessageToast.show("Apply filters first to load data");
            }
            this._loadCompanyCodes();
            this._loadAllowedBukrs();
        },

        /* =========================================================== */
        /* Excel Download — ALL records matching current filter        */
        /* =========================================================== */
     onDownloadReport: async function () {

    var that = this;

    var oViewModel = this.getView().getModel("view");
    oViewModel.setProperty("/busy", true);

    try {

        var oAllocCtrl = this.byId("rep_cb_allocation");
        var sAlloc = oAllocCtrl ? oAllocCtrl.getSelectedKey() : "";

        var aAllData = [];

        /* ===========================================================
           REPORT 01 → TIMESHEET API
        =========================================================== */
        if (this._currentRole === "PAX_JS_REPORT_JS_01" && (sAlloc === "NALL" || sAlloc === "All")) {

            var sFilter = this._buildTimesheetFilter();

            var sUrl = BASE_URL + API.TIMESHEET
                + "?$top=999999"
                + "&$orderby=clock_date desc";

            if (sFilter) {
                sUrl += "&$filter=" + encodeURIComponent(sFilter);
            }

            var res = await fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            });

            var data = await res.json();

            var aResults = data?.d?.results || [];

            aAllData = this._formatTimesheetRecords(aResults);

        } else {

        /* ===========================================================
           OTHER REPORTS → JOBSHEET API
        =========================================================== */

            var sFilter = this._buildFilterString();

            var sUrl = REPORTS_URL + "?$top=999999";

            if (sFilter) {
                sUrl += "&$filter=" + encodeURIComponent(sFilter);
            }

            var res = await fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            });

            var data = await res.json();

            var aResults = data?.d?.results || [];

            aAllData = this._formatRecords(aResults);
        }

        if (!aAllData.length) {
            MessageBox.warning("No data available to download.");
            return;
        }

        // Add serial number
        var aFormatted = aAllData.map(function (item, index) {
            return Object.assign({}, item, {
                sno: index + 1
            });
        });

        var aColumns = this._getExcelColumns();

        var sFileName = (this._roleConfig.title || "Report")
            .replace(/[^a-z0-9]/gi, "_") + ".xlsx";

        var oSheet = new Spreadsheet({
            workbook: { columns: aColumns },
            dataSource: aFormatted,
            fileName: sFileName
        });

        await oSheet.build();

        MessageToast.show(aFormatted.length + " records downloaded successfully");

        oSheet.destroy();

    } catch (err) {

        console.error("Download error:", err);
        MessageBox.error("Failed to download report");

    } finally {

        oViewModel.setProperty("/busy", false);
    }
},


_getCurrentTable: function () {

    var sRole = this._currentRole;

    var mTables = {
        "PAX_JS_REPORT_JS_01": "rep_table_r01",
        "PAX_JS_REPORT_JS_02": "rep_table_r02",
        "PAX_JS_REPORT_JS_03": "rep_table_r03",
        "PAX_JS_REPORT_JS_04": "rep_table_r04",
        "PAX_JS_REPORT_JS_05": "rep_table_r05",
        "PAX_JS_REPORT_JS_06": "rep_table_r06",
        "PAX_JS_REPORT_JS_07": "rep_table_r07",
        "PAX_JS_REPORT_JS_08": "rep_table_r08",
        "PAX_JS_REPORT_JS_09": "rep_table_r09"
    };

    return this.byId(mTables[sRole]);
},


_getColumnsFromTable: function (oTable) {

    var aColumns = [];

    if (!oTable) return aColumns;

    var aUIColumns = oTable.getColumns();

    aUIColumns.forEach(function (oCol, index) {

        var sLabel = "";

        var oHeader = oCol.getHeader();
        if (oHeader && oHeader.getText) {
            sLabel = oHeader.getText();
        }

        // Map column index to property (based on binding order)
        var sProperty = this._getPropertyByColumnIndex(index);

        if (sProperty) {
            aColumns.push({
                label: sLabel,
                property: sProperty,
                type: EdmType.String
            });
        }

    }.bind(this));

    return aColumns;
},

_getPropertyByColumnIndex: function (iIndex) {

    var sRole = this._currentRole;

    var mMapping = {

        /* ================= REPORT 01 ================= */
        "PAX_JS_REPORT_JS_01": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpSkill_set_code",
            "emp_cocode","EmpEmp_comp_name","EmpDivision_code","EmpDivision_name",
            "EmpDept_code","EmpDept_name","EmpSec_code","EmpSec_name",
            "day_js","clock_date","time_in","time_out","JsStatus_js","_allocationLabel"
        ],

        /* ================= REPORT 02 ================= */
       "PAX_JS_REPORT_JS_02": [
    "_idx","JsJobs_no","emp_cocode","EmpEmp_comp_name","EmpDivision_code","EmpDivision_name",
    "dept_code","dept_name","EmpSec_code","EmpSec_name",
    "cc_code","cost_center_nm","EmpCategory_code","EmpCategory_name",
    "JsProj_no","JsProj_desc","JsWbs_no","JsWbs_desc",
    "JsActivity_no","JsActivity_desc","JsWorkorder_no","JsWorkorder_desc",
    "JsNetwork_no","JsPo_number","clock_date","JsJs_date",
    "EmpEmp_no","EmpEmp_name","JsStatus_js",
    "ApprovedBy","ApprovedDate","ApprovedTime",
    "JsNormal_hrs","_totalOT","JsOt1_0","JsOt1_5","JsOt2_0","JsOt3_0","JsOt4_0","ot_hrs_non_ot",
    "JsNormal_hrs","_totalOTCalc",
    "_psap_ot1_0","_psap_ot1_5","_psap_ot2_0","_psap_ot3_0","_psap_ot4_0",
    "_postToSap"
],

        /* ================= REPORT 03 ================= */
        "PAX_JS_REPORT_JS_03": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","emp_cocode","EmpEmp_comp_name",
            "EmpDept_code","EmpDept_name","EmpSec_code","EmpSec_name",
            "clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsProj_desc","JsWbs_no","JsWbs_desc",
            "JsActivity_no","JsActivity_desc","JsWorkorder_no","JsWorkorder_desc",
            "JsNetwork_no","JsStatus_js","_approver1","_altApprover1"
        ],

        /* ================= REPORT 04 ================= */
        "PAX_JS_REPORT_JS_04": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpEmp_comp_name",
            "EmpDivision_code","EmpDivision_name","EmpDept_code","EmpDept_name",
            "EmpSec_code","EmpSec_name","EmpCc_code","EmpCc_name",
            "EmpCategory_code","EmpCategory_name","EmpSkill_set_code",
            "day_js","clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsProj_desc","JsWbs_no","JsWbs_desc",
            "JsNetwork_no","JsActivity_no","JsActivity_desc",
            "JsWorkorder_no","JsWorkorder_desc",
            "JsPo_number","JsTimefrom","JsTimeto","JsNormal_hrs",
            "_totalOT","JsOt1_0","JsOt1_5","JsOt2_0","JsOt3_0","JsOt4_0","ot_hrs_non_ot",
"normal_hrs","_totalOTCalc",
            "_psap_ot1_0","_psap_ot1_5","_psap_ot2_0","_psap_ot3_0","_psap_ot4_0",
            "ApprovedBy","ApprovedDate","ApprovedTime","JsStatus_js",
            "JsSap_status","JsTs_date","JsSap_doc","JsReason"
        ],

        /* ================= REPORT 05 ================= */
        "PAX_JS_REPORT_JS_05": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpEmp_comp_name",
            "EmpDivision_code","EmpDivision_name","EmpDept_code","EmpDept_name",
            "EmpSec_code","EmpSec_name","EmpCc_code","EmpCc_name",
            "EmpCategory_code","EmpCategory_name","EmpSkill_set_code",
            "day_js","clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsWbs_no","JsNetwork_no","JsActivity_no","JsWorkorder_no",
            "JsPo_number","JsTimefrom","JsTimeto",
            "JsStatus_js","_approver1","_altApprover1"
        ],

        /* ================= REPORT 06 ================= */
        "PAX_JS_REPORT_JS_06": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpEmp_comp_name",
            "EmpDivision_code","EmpDivision_name","EmpDept_code","EmpDept_name",
            "EmpSec_code","EmpSec_name","EmpCc_code","EmpCc_name",
            "EmpCategory_code","EmpCategory_name","EmpSkill_set_code",
            "day_js","clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsWbs_no","JsNetwork_no","JsActivity_no","JsWorkorder_no",
            "JsPo_number","JsTimefrom","JsTimeto",
            "JsStatus_js","_approver1","_altApprover1"
        ],

        /* ================= REPORT 07 ================= */
        "PAX_JS_REPORT_JS_07": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpEmp_comp_name",
            "EmpDivision_code","EmpDivision_name","EmpDept_code","EmpDept_name",
            "EmpSec_code","EmpSec_name","EmpCc_code","EmpCc_name",
            "EmpCategory_code","EmpCategory_name","EmpSkill_set_code",
            "day_js","clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsWbs_no","JsNetwork_no","JsActivity_no","JsWorkorder_no",
            "JsPo_number","JsTimefrom","JsTimeto","JsStatus_js"
        ],

        /* ================= REPORT 08 ================= */
        "PAX_JS_REPORT_JS_08": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpEmp_comp_name",
            "EmpDivision_code","EmpDivision_name","EmpDept_code","EmpDept_name",
            "EmpSec_code","EmpSec_name","EmpCc_code","EmpCc_name",
            "EmpCategory_code","EmpCategory_name","EmpSkill_set_code",
            "day_js","clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsWbs_no","JsNetwork_no","JsActivity_no","JsWorkorder_no",
            "JsPo_number","JsTimefrom","JsTimeto",
            "JsStatus_js","_approver1","_altApprover1"
        ],

        /* ================= REPORT 09 ================= */
        "PAX_JS_REPORT_JS_09": [
            "_idx","JsJobs_no","EmpEmp_no","EmpEmp_name","EmpCc_code","EmpEmp_comp_name",
            "EmpDivision_code","EmpDivision_name","EmpDept_code","EmpDept_name",
            "EmpSec_code","EmpSec_name","EmpCc_code","EmpCc_name",
            "EmpCategory_code","EmpCategory_name","EmpSkill_set_code",
            "day_js","clock_date","time_in","time_out","JsJs_date",
            "JsProj_no","JsWbs_no","JsNetwork_no","JsActivity_no","JsWorkorder_no",
            "JsPo_number","JsTimefrom","JsTimeto","JsNormal_hrs",
            "_totalOTRaw","JsOt1_0","JsOt1_5","JsOt2_0","JsOt3_0","JsOt4_0","ot_hrs_non_ot",
"JsNormal_hrs","_totalOTCalc",
            "_psap_ot1_0","_psap_ot1_5","_psap_ot2_0","_psap_ot3_0","_psap_ot4_0",
            "ApprovedBy","ApprovedDate","ApprovedTime",
            "JsSap_status","JsTs_date","JsSap_doc","JsReason"
        ]
    };

    var aProps = mMapping[sRole] || [];

    return aProps[iIndex];
},

        /* =========================================================== */
        /* Excel Column Definitions per Report                         */
        /* =========================================================== */
       _getExcelColumns: function () {
    var sRole = this._currentRole;

    /* ── Report 01 ── */
   if (sRole === "PAX_JS_REPORT_JS_01") {
    var bIsTimesheet = this.getView().getModel("view").getProperty("/isTimesheetData");
    var aColumns = [
        { label: "S.No",                   property: "sno",               type: EdmType.String },
        { label: "Employee No",             property: "EmpEmp_no",         type: EdmType.String },
        { label: "Employee Name",           property: "EmpEmp_name",       type: EdmType.String },
        { label: "Cost Centr Code",         property: "EmpCc_code",        type: EdmType.String },
        { label: "Skill Set Code",          property: "EmpSkill_set_code", type: EdmType.String },
        { label: "Company Code",            property: "emp_cocode",        type: EdmType.String },
        { label: "Company Desc",            property: "EmpEmp_comp_name",  type: EdmType.String }
    ];

    if (!bIsTimesheet) {
        aColumns.push(
            { label: "Division Code",           property: "EmpDivision_code",  type: EdmType.String },
            { label: "Division Desc",           property: "EmpDivision_name",  type: EdmType.String }
        );
    }

    aColumns.push(
        { label: "Department Code",         property: "EmpDept_code",      type: EdmType.String },
        { label: "Department Description",  property: "EmpDept_name",      type: EdmType.String }
    );

    if (!bIsTimesheet) {
        aColumns.push(
            { label: "Section Code",            property: "EmpSec_code",       type: EdmType.String },
            { label: "Section Description",     property: "EmpSec_name",       type: EdmType.String }
        );
    }

    if (!bIsTimesheet) {
    aColumns.splice(1, 0, { label: "Jobsheet No", property: "JsJobs_no", type: EdmType.String });
}

    aColumns.push(
        { label: "Work Day",                property: "day_js",            type: EdmType.String },
        { label: "Clock Date",              property: "clock_date",        type: EdmType.String },
        { label: "Clock In Time",           property: "time_in",           type: EdmType.String },
        { label: "Clock Out Time",          property: "time_out",          type: EdmType.String }
    );

    if (!bIsTimesheet) {
        aColumns.push(
            { label: "Jobsheet Status",         property: "JsStatus_js",       type: EdmType.String }
        );
    }

    aColumns.push(
        { label: "Allocation",              property: "_allocationLabel",  type: EdmType.String }
    );

    return aColumns;
}

    /* ── Report 02 ── */
    if (sRole === "PAX_JS_REPORT_JS_02") {
        return [
            { label: "S.No",                    property: "sno",               type: EdmType.String },
            { label: "Jobsheet No", property: "JsJobs_no", type: EdmType.String },
            { label: "Company Code",            property: "emp_cocode",         type: EdmType.String },
            {label: "Company Desc", property: "EmpEmp_comp_name", type: EdmType.String },
            { label: "Divsn Code",              property: "EmpDivision_code",   type: EdmType.String },
            { label: "Divsn Desc",              property: "EmpDivision_name",   type: EdmType.String },
            { label: "Dept Code",               property: "dept_code",          type: EdmType.String },
            { label: "Dept Desc",               property: "dept_name",          type: EdmType.String },
            { label: "Sectn Code",              property: "EmpSec_code",        type: EdmType.String },
            { label: "Sectn Desc",              property: "EmpSec_name",        type: EdmType.String },
            { label: "Cost Centr Code",         property: "cc_code",            type: EdmType.String },
            { label: "Cost Centr Desc",         property: "cost_center_nm",     type: EdmType.String },
            { label: "Category Code",           property: "EmpCategory_code",   type: EdmType.String },
            { label: "Category Desc",           property: "EmpCategory_name",   type: EdmType.String },
            { label: "Project Code",            property: "JsProj_no",          type: EdmType.String },
            { label: "Project Desc",            property: "JsProj_desc",        type: EdmType.String },
            { label: "WBS Code",                property: "JsWbs_no",           type: EdmType.String },
            { label: "WBS Desc",                property: "JsWbs_desc",         type: EdmType.String },
            { label: "Activity Code",           property: "JsActivity_no",      type: EdmType.String },
            { label: "Activity Desc",           property: "JsActivity_desc",    type: EdmType.String },
            { label: "Maintenance Order Num",   property: "JsWorkorder_no",     type: EdmType.String },
            { label: "Maintenance Order Desc",  property: "JsWorkorder_desc",   type: EdmType.String },
            { label: "Network No",              property: "JsNetwork_no",       type: EdmType.String },
            { label: "PO Number",               property: "JsPo_number",        type: EdmType.String },
            { label: "Clock Date",              property: "clock_date",         type: EdmType.String },
            { label: "Submit Date",             property: "JsJs_date",          type: EdmType.String },
            { label: "Emp Num",                 property: "EmpEmp_no",          type: EdmType.String },
            { label: "Emp Name",                property: "EmpEmp_name",        type: EdmType.String },
            { label: "Status",                  property: "JsStatus_js",        type: EdmType.String },
            { label: "Approved By",             property: "ApprovedBy",         type: EdmType.String },
            { label: "Approved Date",           property: "ApprovedDate",       type: EdmType.String },
            { label: "Approved Time",           property: "ApprovedTime",       type: EdmType.String },
           { label: "Normal Hours",      property: "JsNormal_hrs",  type: EdmType.Number, scale: 2 },
{ label: "Total OT", property: "JsTotalOt", type: EdmType.Number, scale: 2 },
{ label: "OT#1.0",            property: "JsOt1_0",       type: EdmType.Number, scale: 2 },
{ label: "OT#1.5",            property: "JsOt1_5",       type: EdmType.Number, scale: 2 },
{ label: "OT#2.0",            property: "JsOt2_0",       type: EdmType.Number, scale: 2 },
{ label: "OT#3.0",            property: "JsOt3_0",       type: EdmType.Number, scale: 2 },
{ label: "OT#4.0",            property: "JsOt4_0",       type: EdmType.Number, scale: 2 },
{ label: "OT Hours (For No OT)", property: "ot_hrs_non_ot", type: EdmType.Number, scale: 2 },
{ label: "Posted NT",         property: "JsNormal_hrs",  type: EdmType.Number, scale: 2 },
{ label: "Posted Total OT",   property: "_totalOTCalc",  type: EdmType.Number, scale: 2 },
{ label: "Posted OT 1",       property: "_psap_ot1_0",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 1.5",     property: "_psap_ot1_5",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 2",       property: "_psap_ot2_0",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 3",       property: "_psap_ot3_0",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 4",       property: "_psap_ot4_0",   type: EdmType.Number, scale: 2 },
            { label: "Post To SAP",             property: "_postToSap",         type: EdmType.String }
        ];
    }

    /* ── Report 03 ── */
    if (sRole === "PAX_JS_REPORT_JS_03") {
        return [
            { label: "NO.",                     property: "sno",               type: EdmType.String },
            { label: "JOBSHEET NO", property: "JsJobs_no", type: EdmType.String },
            { label: "EMP NO",                  property: "EmpEmp_no",         type: EdmType.String },
            { label: "EMP NAME",                property: "EmpEmp_name",       type: EdmType.String },
            { label: "COMP.CODE",               property: "emp_cocode",        type: EdmType.String },
            { label: "COMP.NAME",               property: "EmpEmp_comp_name",  type: EdmType.String },
            { label: "DEPT.CODE",               property: "EmpDept_code",      type: EdmType.String },
            { label: "DEPT.NAME",               property: "EmpDept_name",      type: EdmType.String },
            { label: "SECT.CODE",               property: "EmpSec_code",       type: EdmType.String },
            { label: "SECT.NAME",               property: "EmpSec_name",       type: EdmType.String },
            { label: "Clock Date",              property: "clock_date",        type: EdmType.String },
            { label: "Clock Time In",           property: "time_in",           type: EdmType.String },
            { label: "Clock Time Out",          property: "time_out",          type: EdmType.String },
            { label: "SUBMITTED DATE",          property: "JsJs_date",         type: EdmType.String },
            { label: "PROJ.NO",                 property: "JsProj_no",         type: EdmType.String },
            { label: "PROJECT DESC",            property: "JsProj_desc",       type: EdmType.String },
            { label: "WBS NO",                  property: "JsWbs_no",          type: EdmType.String },
            { label: "WBS DESC",                property: "JsWbs_desc",        type: EdmType.String },
            { label: "ACT.NO",                  property: "JsActivity_no",     type: EdmType.String },
            { label: "ACTIVITY DESC",           property: "JsActivity_desc",   type: EdmType.String },
            { label: "WORK ORDER NO",           property: "JsWorkorder_no",    type: EdmType.String },
            { label: "WORK ORDER DESC",         property: "JsWorkorder_desc",  type: EdmType.String },
            { label: "NETWORK NO",              property: "JsNetwork_no",      type: EdmType.String },
            { label: "STATUS",                  property: "JsStatus_js",       type: EdmType.String },
            { label: "APPROVER 1 [DM]",         property: "_approver1",        type: EdmType.String },
            { label: "ALT APPROVER 1 [DM]",     property: "_altApprover1",     type: EdmType.String }
        ];
    }

    /* ── Report 04 ── */
    if (sRole === "PAX_JS_REPORT_JS_04") {
        return [
            { label: "Serial No",               property: "sno",               type: EdmType.String },
            { label: "Jobsheet No", property: "JsJobs_no", type: EdmType.String },
            { label: "Employee No",             property: "EmpEmp_no",         type: EdmType.String },
            { label: "Employee Name",           property: "EmpEmp_name",       type: EdmType.String },
            { label: "Company Code",            property: "emp_cocode",        type: EdmType.String },
            { label: "Company Desc",            property: "EmpEmp_comp_name",  type: EdmType.String },
            { label: "Division Code",           property: "EmpDivision_code",  type: EdmType.String },
            { label: "Division Desc",           property: "EmpDivision_name",  type: EdmType.String },
            { label: "Dept Code",               property: "EmpDept_code",      type: EdmType.String },
            { label: "Dept Desc",               property: "EmpDept_name",      type: EdmType.String },
            { label: "Section Code",            property: "EmpSec_code",       type: EdmType.String },
            { label: "Section Desc",            property: "EmpSec_name",       type: EdmType.String },
            { label: "Cost Centre Code",        property: "EmpCc_code",        type: EdmType.String },
            { label: "Cost Centre Desc",        property: "EmpCc_name",        type: EdmType.String },
            { label: "Category Code",           property: "EmpCategory_code",  type: EdmType.String },
            { label: "Category Name",           property: "EmpCategory_name",  type: EdmType.String },
            { label: "Skill Set Code",          property: "EmpSkill_set_code", type: EdmType.String },
            { label: "Work Day",                property: "day_js",            type: EdmType.String },
            { label: "Clock In Date",           property: "clock_date",        type: EdmType.String },
            { label: "Clock In Time",           property: "time_in",           type: EdmType.String },
            { label: "Clock Out Time",          property: "time_out",          type: EdmType.String },
            { label: "Submitted Date",          property: "JsJs_date",         type: EdmType.String },
            { label: "Project Code",            property: "JsProj_no",         type: EdmType.String },
            { label: "Project Desc",            property: "JsProj_desc",       type: EdmType.String },
            { label: "WBS Code",                property: "JsWbs_no",          type: EdmType.String },
            { label: "WBS Desc",                property: "JsWbs_desc",        type: EdmType.String },
            { label: "Network No",              property: "JsNetwork_no",      type: EdmType.String },
            { label: "Activity Code",           property: "JsActivity_no",     type: EdmType.String },
            { label: "Activity Desc",           property: "JsActivity_desc",   type: EdmType.String },
            { label: "Maintenance Order Num",   property: "JsWorkorder_no",    type: EdmType.String },
            { label: "Maintenance Order Desc",  property: "JsWorkorder_desc",  type: EdmType.String },
            { label: "PO Number",               property: "JsPo_number",       type: EdmType.String },
            { label: "Project Time In",         property: "JsTimefrom",        type: EdmType.String },
            { label: "Project Time Out",        property: "JsTimeto",          type: EdmType.String },
            { label: "Normal Hours",      property: "JsNormal_hrs",  type: EdmType.Number, scale: 2 },
{ label: "Total OT", property: "JsTotalOt", type: EdmType.Number, scale: 2 },
{ label: "OT#1.0",            property: "JsOt1_0",       type: EdmType.Number, scale: 2 },
{ label: "OT#1.5",            property: "JsOt1_5",       type: EdmType.Number, scale: 2 },
{ label: "OT#2.0",            property: "JsOt2_0",       type: EdmType.Number, scale: 2 },
{ label: "OT#3.0",            property: "JsOt3_0",       type: EdmType.Number, scale: 2 },
{ label: "OT#4.0",            property: "JsOt4_0",       type: EdmType.Number, scale: 2 },
{ label: "OT Hours (For No OT)", property: "ot_hrs_non_ot", type: EdmType.Number, scale: 2 },
{ label: "Posted NT", property: "JsNormal_hrs", type: EdmType.Number, scale: 2 },
{ label: "Posted Total OT",   property: "_totalOTCalc",  type: EdmType.Number, scale: 2 },
{ label: "Posted OT 1",       property: "_psap_ot1_0",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 1.5",     property: "_psap_ot1_5",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 2",       property: "_psap_ot2_0",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 3",       property: "_psap_ot3_0",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 4",       property: "_psap_ot4_0",   type: EdmType.Number, scale: 2 },
            { label: "Approved By",             property: "ApprovedBy",        type: EdmType.String },
            { label: "Approved Date",           property: "ApprovedDate",      type: EdmType.String },
            { label: "Approved Time",           property: "ApprovedTime",      type: EdmType.String },
            { label: "Jobsheet Status",         property: "JsStatus_js",       type: EdmType.String },
            { label: "SAP Status",              property: "JsSap_status",      type: EdmType.String },
            { label: "Posted Date",             property: "ApprovedDate",         type: EdmType.String },
            { label: "SAP Document No",         property: "JsSap_doc",         type: EdmType.String },
            { label: "SAP Error Message",       property: "JsReason",          type: EdmType.String }
        ];
    }

    /* ── Reports 05 / 06 / 07 / 08 ── */
    var aApproverColumns = [
        { label: "Serial No",               property: "sno",               type: EdmType.String },
        { label: "Jobsheet No", property: "JsJobs_no", type: EdmType.String },
        { label: "Employee No",             property: "EmpEmp_no",         type: EdmType.String },
        { label: "Employee Name",           property: "EmpEmp_name",       type: EdmType.String },
        { label: "Company Code",            property: "emp_cocode",        type: EdmType.String },
        { label: "Company Desc",            property: "EmpEmp_comp_name",  type: EdmType.String },
        { label: "Division Code",           property: "EmpDivision_code",  type: EdmType.String },
        { label: "Division Desc",           property: "EmpDivision_name",  type: EdmType.String },
        { label: "Dept Code",               property: "EmpDept_code",      type: EdmType.String },
        { label: "Dept Desc",               property: "EmpDept_name",      type: EdmType.String },
        { label: "Section Code",            property: "EmpSec_code",       type: EdmType.String },
        { label: "Section Desc",            property: "EmpSec_name",       type: EdmType.String },
        { label: "Cost Centre Code",        property: "EmpCc_code",        type: EdmType.String },
        { label: "Cost Centre Desc",        property: "EmpCc_name",        type: EdmType.String },
        { label: "Category Code",           property: "EmpCategory_code",  type: EdmType.String },
        { label: "Category Name",           property: "EmpCategory_name",  type: EdmType.String },
        { label: "Skill Set Code",          property: "EmpSkill_set_code", type: EdmType.String },
        { label: "Work Day",                property: "day_js",            type: EdmType.String },
        { label: "Clock In Date",           property: "clock_date",        type: EdmType.String },
        { label: "Clock In Time",           property: "time_in",           type: EdmType.String },
        { label: "Clock Out Time",          property: "time_out",          type: EdmType.String },
        { label: "Submitted Date",          property: "JsJs_date",         type: EdmType.String },
        { label: "Project No",              property: "JsProj_no",         type: EdmType.String },
        { label: "WBS No",                  property: "JsWbs_no",          type: EdmType.String },
        { label: "Network No",              property: "JsNetwork_no",      type: EdmType.String },
        { label: "Activity Code",           property: "JsActivity_no",     type: EdmType.String },
        { label: "Maintenance Order Num",   property: "JsWorkorder_no",    type: EdmType.String },
        { label: "PO Number",               property: "JsPo_number",       type: EdmType.String },
        { label: "Project Time In",         property: "JsTimefrom",        type: EdmType.String },
        { label: "Project Time Out",        property: "JsTimeto",          type: EdmType.String },
        { label: "STATUS",                  property: "JsStatus_js",       type: EdmType.String },
        { label: "APPROVER 1 [DM]",         property: "_approver1",        type: EdmType.String },
        { label: "ALT APPROVER 1 [DM]",     property: "_altApprover1",     type: EdmType.String }
    ];

    if (sRole === "PAX_JS_REPORT_JS_05" || sRole === "PAX_JS_REPORT_JS_06" ||
        sRole === "PAX_JS_REPORT_JS_07" || sRole === "PAX_JS_REPORT_JS_08") {
        return aApproverColumns;
    }

    /* ── Report 09 ── */
    if (sRole === "PAX_JS_REPORT_JS_09") {
        return [
            { label: "Serial No",               property: "sno",               type: EdmType.String },
            { label: "Jobsheet No", property: "JsJobs_no", type: EdmType.String },
            { label: "Employee No",             property: "EmpEmp_no",         type: EdmType.String },
            { label: "Employee Name",           property: "EmpEmp_name",       type: EdmType.String },
            { label: "Company Code",            property: "emp_cocode",        type: EdmType.String },
            { label: "Company Desc",            property: "EmpEmp_comp_name",  type: EdmType.String },
            { label: "Division Code",           property: "EmpDivision_code",  type: EdmType.String },
            { label: "Division Desc",           property: "EmpDivision_name",  type: EdmType.String },
            { label: "Dept Code",               property: "EmpDept_code",      type: EdmType.String },
            { label: "Dept Desc",               property: "EmpDept_name",      type: EdmType.String },
            { label: "Section Code",            property: "EmpSec_code",       type: EdmType.String },
            { label: "Section Desc",            property: "EmpSec_name",       type: EdmType.String },
            { label: "Cost Centre Code",        property: "EmpCc_code",        type: EdmType.String },
            { label: "Cost Centre Desc",        property: "EmpCc_name",        type: EdmType.String },
            { label: "Category Code",           property: "EmpCategory_code",  type: EdmType.String },
            { label: "Category Name",           property: "EmpCategory_name",  type: EdmType.String },
            { label: "Skill Set Code",          property: "EmpSkill_set_code", type: EdmType.String },
            { label: "Work Day",                property: "day_js",            type: EdmType.String },
            { label: "Clock In Date",           property: "clock_date",        type: EdmType.String },
            { label: "Clock In Time",           property: "time_in",           type: EdmType.String },
            { label: "Clock Out Time",          property: "time_out",          type: EdmType.String },
            { label: "Submitted Date",          property: "JsJs_date",         type: EdmType.String },
            { label: "Project No",              property: "JsProj_no",         type: EdmType.String },
            { label: "WBS No",                  property: "JsWbs_no",          type: EdmType.String },
            { label: "Network No",              property: "JsNetwork_no",      type: EdmType.String },
            { label: "Activity Code",           property: "JsActivity_no",     type: EdmType.String },
            { label: "Maintenance Order Num",   property: "JsWorkorder_no",    type: EdmType.String },
            { label: "PO Number",               property: "JsPo_number",       type: EdmType.String },
            { label: "Project Time In",         property: "JsTimefrom",        type: EdmType.String },
            { label: "Project Time Out",        property: "JsTimeto",          type: EdmType.String },
{ label: "Normal Hours",      property: "JsNormal_hrs",   type: EdmType.Number, scale: 2 },
{ label: "Total OT", property: "JsTotalOt", type: EdmType.Number, scale: 2 },
{ label: "OT#1.0",            property: "JsOt1_0",        type: EdmType.Number, scale: 2 },
{ label: "OT#1.5",            property: "JsOt1_5",        type: EdmType.Number, scale: 2 },
{ label: "OT#2.0",            property: "JsOt2_0",        type: EdmType.Number, scale: 2 },
{ label: "OT#3.0",            property: "JsOt3_0",        type: EdmType.Number, scale: 2 },
{ label: "OT#4.0",            property: "JsOt4_0",        type: EdmType.Number, scale: 2 },
{ label: "OT Hours (For No OT)", property: "ot_hrs_non_ot", type: EdmType.Number, scale: 2 },
{ label: "Posted NT",         property: "JsNormal_hrs",   type: EdmType.Number, scale: 2 },
{ label: "Posted Total OT",   property: "_totalOTCalc",   type: EdmType.Number, scale: 2 },
{ label: "Posted OT 1",       property: "_psap_ot1_0",    type: EdmType.Number, scale: 2 },
{ label: "Posted OT 1.5",     property: "_psap_ot1_5",    type: EdmType.Number, scale: 2 },
{ label: "Posted OT 2",       property: "_psap_ot2_0",    type: EdmType.Number, scale: 2 },
{ label: "Posted OT 3",       property: "_psap_ot3_0",    type: EdmType.Number, scale: 2 },
{ label: "Posted OT 4",       property: "_psap_ot4_0",    type: EdmType.Number, scale: 2 },
            { label: "Approved By",             property: "ApprovedBy",        type: EdmType.String },
            { label: "Approved Date",           property: "ApprovedDate",      type: EdmType.String },
            { label: "Approved Time",           property: "ApprovedTime",      type: EdmType.String },
            { label: "SAP Status",              property: "JsSap_status",      type: EdmType.String },
            { label: "Posted Date",             property: "ApprovedDate",         type: EdmType.String },
            { label: "SAP Document No",         property: "JsSap_doc",         type: EdmType.String },
            { label: "SAP Error Message",       property: "JsReason",          type: EdmType.String }
        ];
    }

    return [];
},

        /* =========================================================== */
        /* Utilities                                                   */
        /* =========================================================== */
        /**
         * Formats company dropdown item text as "bukrs - butxt"
         * e.g. "DA11 - PaxOcean Singapore Pte Ltd"
         */
        _formatCompanyItem: function (sBukrs, sButxt) {
            if (!sBukrs) { return ""; }
            return sBukrs + (sButxt ? " - " + sButxt : "");
        },

        _formatODataDate: function (sValue) {
            if (!sValue) { return ""; }
            if (sValue.indexOf("/Date(") === -1) { return sValue; }
            var iTime = parseInt(sValue.match(/\d+/)[0], 10);
            var oDate = new Date(iTime);
            return String(oDate.getDate()).padStart(2, "0") + "-"
                + String(oDate.getMonth() + 1).padStart(2, "0") + "-"
                + oDate.getFullYear();
        },

        formatOTValue: function (fValue, sStatus) {
    var n = parseFloat(fValue) || 0;
    if (n <= 0) { return String(n); }
    var s = (sStatus || "").toLowerCase();
    if (s === "reversed" || s === "revapprove") {
        return "-" + n;
    }
    return String(n);
},

        formatAllocationLabel: function (sAllocation) {
    if (!sAllocation || sAllocation.trim() === "" || sAllocation.trim() === "NALL") {
        return "Not Allocated";
    }
    if (sAllocation.trim() === "FULL") {
        return "Fully Allocated";
    }
    if (sAllocation.trim() === "PAR") {
        return "Partially Allocated";
    }
    return sAllocation;
},

        formatStatusState: function (sStatus) {
            if (!sStatus) { return "None"; }
            var s = sStatus.toLowerCase();
            if (s === "approved" || s === "reversed")          { return "Success"; }
            if (s === "returned" || s === "reversal approve")  { return "Warning"; }
            if (s === "pending")                               { return "Information"; }
            if (s === "failed")                                { return "Error"; }
            if (s === "draft")                                 { return "None"; }
            return "None";
        },

        formatSNo: function (iIdx) {
    return iIdx + 1;
}

    });
});