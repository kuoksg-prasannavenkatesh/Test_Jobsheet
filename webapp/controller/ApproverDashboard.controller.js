sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, MessageToast, MessageBox, API) {
    "use strict";

    const AUTH_HEADER = "Basic " + btoa(API.USER_NAME + ":" + API.PASSWORD);
    const TOKEN_URL = API.TOKEN_URL;
    const WF_BASE = API.WF_BASE;
    const CLIENT_ID = API.CLIENT_ID;
    const CLIENT_SECRET = API.CLIENT_SECRET;
    const BASE_URL = API.BASE_URL;
    const ENTITY_PATH = API.JOBSHEET_DATA;

    // ── Minimum characters before triggering server search ──
    const MIN_SEARCH_CHARS = 2;
    // ── Debounce delay (ms) ──
    const DEBOUNCE_MS = 400;

    return Controller.extend("kuokjobsheet.controller.ApproverDashboard", {

        /* =========================================================== */
        /* Lifecycle                                                    */
        /* =========================================================== */
        onInit: function () {

            sap.ui.getCore().getEventBus().subscribe(
    "ApproverDashboard",
    "Refresh",
    this.refreshDashboard,
    this
);

            this._initModels();
            this._extractUrlParams();
            this._loadMasterData();

            // Internal state
            this._jobsheetSearchQuery = "";
            this._jobsheetStatusFilter = "All";
            this._activeFilters = null;

            // Selected keys for each token field (controller-managed, not model-bound)
            this._selectedProjectKeys = [];
            this._selectedWBSKeys = [];
            this._selectedNetworkKeys = [];
            this._selectedActivityKeys = [];
            this._selectedWorkOrderKeys = [];

            // Debounce timers
            this._projectDebounce = null;
            this._wbsDebounce = null;
            this._networkDebounce = null;
            this._activityDebounce = null;
            this._workOrderDebounce = null;

            // Attach table update hook
            this.getView().addEventDelegate({
                onAfterRendering: () => {
                    const oTable = this.byId("table_jobsheets");
                    if (oTable) {
                        oTable.attachUpdateFinished(
                            this._controlSelectableRows.bind(this)
                        );
                    }
                }
            });

            this._setupColumnReordering();
            // ── Initial load: count first, then first page ──
            this._loadCountThenPage(true);
        },

        refreshDashboard: function () {

    console.log("Refreshing Approver Dashboard...");

    // show loading overlay
    this.getView().setBusy(true);

    setTimeout(() => {

        this._loadCountThenPage(true);

        // remove loading overlay
        this.getView().setBusy(false);

    }, 3000);

},



        /* =========================================================== */
        /* Column Reordering                                            */
        /* =========================================================== */
        _setupColumnReordering: function () {
            var oTable = this.byId("table_jobsheets");
            if (!oTable) return;

            oTable.addEventDelegate({
                onAfterRendering: function () {
                    var aColumns = oTable.getColumns();
                    aColumns.forEach(function (oColumn, iIndex) {
                        var oDomRef = oColumn.getDomRef();
                        if (!oDomRef) return;

                        oDomRef.setAttribute("draggable", "true");
                        oDomRef.style.cursor = "move";

                        oDomRef.addEventListener("dragstart", function (oEvent) {
                            oEvent.dataTransfer.effectAllowed = "move";
                            oEvent.dataTransfer.setData("text/plain", iIndex);
                        }.bind(this));

                        oDomRef.addEventListener("dragover", function (oEvent) {
                            oEvent.preventDefault();
                            oEvent.dataTransfer.dropEffect = "move";
                        });

                        oDomRef.addEventListener("drop", function (oEvent) {
                            oEvent.preventDefault();
                            var iDragIndex = parseInt(oEvent.dataTransfer.getData("text/plain"));
                            if (iDragIndex !== iIndex) {
                                this._reorderColumn(iDragIndex, iIndex);
                            }
                        }.bind(this));
                    }.bind(this));
                }.bind(this)
            });
        },

        _reorderColumn: function (iFromIndex, iToIndex) {
            var oTable = this.byId("table_jobsheets");
            if (!oTable) return;

            var aColumns = oTable.getColumns();
            var oColumn = aColumns[iFromIndex];
            oTable.removeColumn(oColumn);
            oTable.insertColumn(oColumn, iToIndex);

            oTable.getItems().forEach(function (oItem) {
                var aCells = oItem.getCells();
                var oCell = aCells[iFromIndex];
                oItem.removeCell(oCell);
                oItem.insertCell(oCell, iToIndex);
            });

            MessageToast.show("Column moved successfully");
        },

        /* =========================================================== */
        /* Extract Email / Role from URL                                */
        /* =========================================================== */
        _extractUrlParams: function () {
            try {
                const sHash = window.location.hash;
                const sSearch = window.location.search;
                let sEmail = null, sRole = null;

                if (sHash && sHash.includes("?")) {
                    const oP = new URLSearchParams(sHash.split("?")[1]);
                    sEmail = oP.get("email");
                    sRole = oP.get("role");
                }
                if (!sEmail && sSearch) {
                    const oP = new URLSearchParams(sSearch);
                    sEmail = oP.get("email");
                    sRole = oP.get("role");
                }

                this._userEmail = sEmail ? decodeURIComponent(sEmail) : null;
                this._userRole = sRole ? decodeURIComponent(sRole) : null;

            } catch (err) {
                this._userEmail = null;
                this._userRole = null;
            }
        },


        /* =========================================================== */
        /* Model Init                                                   */
        /* =========================================================== */
        _initModels: function () {
            this.getView().setModel(new JSONModel({
                pendingCount: 0,
                approvedCount: 0,
                rejectedCount: 0
            }), "kpi");

            this.getView().setModel(new JSONModel({
                selectedCount: 0
            }), "ui");

            // Filter model
            const oFilterModel = new JSONModel({
                selectedCompany: "all",
                searchQuery: "",
                startDate: "",
                endDate: "",
                companies: [],
                // Suggestion lists for search-as-you-type fields
                projectSuggestions: [],
                projectSearching: false,
                wbsSuggestions: [],
                networkSuggestions: [],
                activitySuggestions: [],
                workOrderSuggestions: [],
                // Busy indicators
                wbsSearching: false,
                networkSearching: false,
                activitySearching: false,
                workOrderSearching: false
            });
            oFilterModel.setSizeLimit(10000);
            this.getView().setModel(oFilterModel, "filter");

            this.getView().setModel(new JSONModel({
                currentPage: 1,
                itemsPerPage: 10,
                totalPages: 0,
                totalItems: 0
            }), "pagination");

            // Main data model
            const oMainModel = new JSONModel({
                paginatedJobSheets: [],
                userType: "EO"
            });
            oMainModel.setSizeLimit(10000);
            this.getView().setModel(oMainModel);
        },


        /* =========================================================== */
        /* Generic OData helper                                         */
        /* =========================================================== */
        _fetchOData: function (sPath) {
            return fetch(BASE_URL + sPath, {
                headers: { "Authorization": AUTH_HEADER }
            }).then(r => r.json());
        },

        /* =========================================================== */
        /* Master Data — only Project + Company Code on init           */
        /* =========================================================== */
        _loadMasterData: function () {
            this._loadCompanyCodes();
        },

        _loadCompanyCodes: function () {
            const sCached = sessionStorage.getItem("cache_companycodes");
            if (sCached) {
                try {
                    const a = JSON.parse(sCached);
                    this.getView().getModel("filter").setProperty("/companies", a);
                    return;
                } catch (e) {
                    sessionStorage.removeItem("cache_companycodes");
                }
            }

            fetch(BASE_URL + `${API.COMPANY_CODE}?$top=9999`, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    const a = (data?.d?.results || []).map(x => ({
                        key: x.bukrs, name: `${x.bukrs} - ${x.butxt || ""}`
                    }));
                    a.unshift({ key: "all", name: "All" });
                    this.getView().getModel("filter").setProperty("/companies", a);
                    try { sessionStorage.setItem("cache_companycodes", JSON.stringify(a)); } catch (e) { /* quota exceeded */ }
                })
                .catch(err => {
                    MessageToast.show("Failed to load company codes");
                });
        },

        /* =========================================================== */
        /* Generic search-as-you-type helper                           */
        /* =========================================================== */

       
        _liveSearch: function (sTerm, sDebounceKey, sBusyProp, sSuggProp, fnFetch) {
            const oFilterModel = this.getView().getModel("filter");

            if (sTerm.length < MIN_SEARCH_CHARS) {
                oFilterModel.setProperty(sSuggProp, []);
                oFilterModel.setProperty(sBusyProp, false);
                if (this[sDebounceKey]) clearTimeout(this[sDebounceKey]);
                return;
            }

            if (this[sDebounceKey]) clearTimeout(this[sDebounceKey]);
            this[sDebounceKey] = setTimeout(() => {
                oFilterModel.setProperty(sBusyProp, true);
                oFilterModel.setProperty(sSuggProp, []);
                fnFetch(sTerm)
                    .then(aResults => {
                        oFilterModel.setProperty(sSuggProp, aResults);
                        oFilterModel.setProperty(sBusyProp, false);
                    })
                    .catch(err => {
                        oFilterModel.setProperty(sBusyProp, false);
                    });
            }, DEBOUNCE_MS);
        },

        
        _onSuggestionSelect: function (oEvent, sInputId, sSuggProp, aSelectedKeysArr) {
            const oItem = oEvent.getSource();
            const oCtx = oItem.getBindingContext("filter");
            if (!oCtx) return;

            const oSelected = oCtx.getObject();
            const oFilterModel = this.getView().getModel("filter");

            if (aSelectedKeysArr.find(k => k === oSelected.key)) {
                // Already selected — just clear
                oFilterModel.setProperty(sSuggProp, []);
                const oInput = this.byId(sInputId);
                if (oInput) oInput.setValue("");
                return;
            }

            const oInput = this.byId(sInputId);
            if (oInput) {
                oInput.addToken(new sap.m.Token({
                    key: oSelected.key,
                    text: oSelected.name
                }));
                oInput.setValue("");
            }

            aSelectedKeysArr.push(oSelected.key);
            oFilterModel.setProperty(sSuggProp, []);
        },

        
        _onTokenUpdate: function (oEvent, aSelectedKeysArr) {
            if (oEvent.getParameter("type") !== "removed") return;
            const aRemovedTokens = oEvent.getParameter("removedTokens") || [];
            aRemovedTokens.forEach(oToken => {
                const sKey = oToken.getKey();
                const idx = aSelectedKeysArr.indexOf(sKey);
                if (idx > -1) aSelectedKeysArr.splice(idx, 1);
            });
        },

        /* =========================================================== */
        /* Project — search-as-you-type (client-side, from cache)      */
        /* =========================================================== */
        onProjectSearch: function (oEvent) {
            const sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(
                sTerm,
                "_projectDebounce",
                "/projectSearching",
                "/projectSuggestions",
                this._fetchProjectSuggestions.bind(this)
            );
        },

        _fetchProjectSuggestions: function (sTerm) {
            const aSelected = this._selectedProjectKeys;
            const sTermUpper = sTerm.toUpperCase();
            const sFilter = "(startswith(pspid,'" + sTerm + "') or substringof('" + sTerm + "',post1))";
            const sUrl = BASE_URL + API.PROJECT
                + "?$top=20&$filter=" + encodeURIComponent(sFilter)
                + "&$orderby=pspid asc";

            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    let aResults = (data?.d?.results || [])
                        .filter(x => !aSelected.includes(x.pspid))
                        .map(x => ({ key: x.pspid, name: x.pspid + " - " + (x.post1 || "") }));
                    // If exact key match found, show only that one
                    const oExact = aResults.find(x => x.key.toUpperCase() === sTermUpper);
                    if (oExact) aResults = [oExact];
                    return aResults;
                });
        },

        onProjectSuggestionSelect: function (oEvent) {
            this._onSuggestionSelect(oEvent, "miProject", "/projectSuggestions", this._selectedProjectKeys);
        },

        onProjectTokenUpdate: function (oEvent) {
            this._onTokenUpdate(oEvent, this._selectedProjectKeys);
        },

        /* =========================================================== */
        /* WBS — search-as-you-type                                    */
        /* =========================================================== */
        onWBSSearch: function (oEvent) {
            const sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(
                sTerm,
                "_wbsDebounce",
                "/wbsSearching",
                "/wbsSuggestions",
                this._fetchWBSSuggestions.bind(this)
            );
        },

        _fetchWBSSuggestions: function (sTerm) {
            const aSelected = this._selectedWBSKeys;
            const sTermUpper = sTerm.toUpperCase();
            const sFilter = `(startswith(posid,'${sTerm}') or substringof('${sTerm}',post1_wbs))`;
            const sUrl = BASE_URL + API.WBS
                + "?$top=20&$filter=" + encodeURIComponent(sFilter)
                + "&$orderby=posid asc";

            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    let aResults = (data?.d?.results || [])
                        .filter(x => !aSelected.includes(x.posid))
                        .map(x => ({ key: x.posid, name: `${x.posid} - ${x.post1_wbs || ""}` }));
                    const oExact = aResults.find(x => x.key.toUpperCase() === sTermUpper);
                    if (oExact) aResults = [oExact];
                    return aResults;
                });
        },

        onWBSSuggestionSelect: function (oEvent) {
            this._onSuggestionSelect(oEvent, "miWBS", "/wbsSuggestions", this._selectedWBSKeys);
        },

        onWBSTokenUpdate: function (oEvent) {
            this._onTokenUpdate(oEvent, this._selectedWBSKeys);
        },

        /* =========================================================== */
        /* Network — search-as-you-type                                */
        /* =========================================================== */
        onNetworkSearch: function (oEvent) {
            const sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(
                sTerm,
                "_networkDebounce",
                "/networkSearching",
                "/networkSuggestions",
                this._fetchNetworkSuggestions.bind(this)
            );
        },

        _fetchNetworkSuggestions: function (sTerm) {
            const aSelected = this._selectedNetworkKeys;
            const sTermUpper = sTerm.toUpperCase();
            const sFilter = `(startswith(aufnr,'${sTerm}') or substringof('${sTerm}',ktext))`;
            const sUrl = BASE_URL + API.NETWORK
                + "?$top=20&$filter=" + encodeURIComponent(sFilter)
                + "&$orderby=aufnr asc";

            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    let aResults = (data?.d?.results || [])
                        .filter(x => !aSelected.includes(x.aufnr))
                        .map(x => ({ key: x.aufnr, name: `${x.aufnr} - ${x.ktext || ""}` }));
                    const oExact = aResults.find(x => x.key.toUpperCase() === sTermUpper);
                    if (oExact) aResults = [oExact];
                    return aResults;
                });
        },

        onNetworkSuggestionSelect: function (oEvent) {
            this._onSuggestionSelect(oEvent, "miNetwork", "/networkSuggestions", this._selectedNetworkKeys);
        },

        onNetworkTokenUpdate: function (oEvent) {
            this._onTokenUpdate(oEvent, this._selectedNetworkKeys);
        },

        /* =========================================================== */
        /* Activity — search-as-you-type                               */
        /* =========================================================== */
        onActivitySearch: function (oEvent) {
            const sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(
                sTerm,
                "_activityDebounce",
                "/activitySearching",
                "/activitySuggestions",
                this._fetchActivitySuggestions.bind(this)
            );
        },

        _fetchActivitySuggestions: function (sTerm) {
            const aSelected = this._selectedActivityKeys;
            const sTermUpper = sTerm.toUpperCase();
            const sFilter = `(startswith(vornr,'${sTerm}') or substringof('${sTerm}',ltxa1))`;
            const sUrl = BASE_URL + API.ACTIVITY
                + "?$top=20&$filter=" + encodeURIComponent(sFilter)
                + "&$orderby=vornr asc";

            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    let aResults = (data?.d?.results || [])
                        .filter(x => !aSelected.includes(x.vornr))
                        .map(x => ({ key: x.vornr, name: `${x.vornr} - ${x.ltxa1 || ""}` }));
                    const oExact = aResults.find(x => x.key.toUpperCase() === sTermUpper);
                    if (oExact) aResults = [oExact];
                    return aResults;
                });
        },

        onActivitySuggestionSelect: function (oEvent) {
            this._onSuggestionSelect(oEvent, "miActivity", "/activitySuggestions", this._selectedActivityKeys);
        },

        onActivityTokenUpdate: function (oEvent) {
            this._onTokenUpdate(oEvent, this._selectedActivityKeys);
        },

        /* =========================================================== */
        /* Work Order — search-as-you-type                             */
        /* =========================================================== */
        onWorkOrderSearch: function (oEvent) {
            const sTerm = (oEvent.getParameter("newValue") || "").trim();
            this._liveSearch(
                sTerm,
                "_workOrderDebounce",
                "/workOrderSearching",
                "/workOrderSuggestions",
                this._fetchWorkOrderSuggestions.bind(this)
            );
        },

        _fetchWorkOrderSuggestions: function (sTerm) {
            const aSelected = this._selectedWorkOrderKeys;
            const sTermUpper = sTerm.toUpperCase();
            const sFilter = `(startswith(aufnr,'${sTerm}') or substringof('${sTerm}',ktext))`;
            const sUrl = BASE_URL
                + API.WORK_ORDER
                + "?$top=20&$filter=" + encodeURIComponent(sFilter)
                + "&$orderby=aufnr asc";

            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Accept": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    let aResults = (data?.d?.results || [])
                        .filter(x => !aSelected.includes(x.aufnr))
                        .map(x => ({ key: x.aufnr, name: `${x.aufnr} - ${x.ktext || ""}` }));
                    const oExact = aResults.find(x => x.key.toUpperCase() === sTermUpper);
                    if (oExact) aResults = [oExact];
                    return aResults;
                });
        },

        onWorkOrderSuggestionSelect: function (oEvent) {
            this._onSuggestionSelect(oEvent, "miWorkOrder", "/workOrderSuggestions", this._selectedWorkOrderKeys);
        },

        onWorkOrderTokenUpdate: function (oEvent) {
            this._onTokenUpdate(oEvent, this._selectedWorkOrderKeys);
        },

        /* =========================================================== */
        /* Helper: clear a MultiInput token field                      */
        /* =========================================================== */
        _clearMultiInput: function (sInputId, sSuggProp, sBusyProp, aKeysArr, sDebounceKey) {
            if (this[sDebounceKey]) clearTimeout(this[sDebounceKey]);
            aKeysArr.length = 0; // clear in place
            const oFilterModel = this.getView().getModel("filter");
            oFilterModel.setProperty(sSuggProp, []);
            oFilterModel.setProperty(sBusyProp, false);
            const oInput = this.byId(sInputId);
            if (oInput) { oInput.removeAllTokens(); oInput.setValue(""); }
        },

        _getMultiSelectKeys: function (sId) {
            const oCtrl = this.byId(sId);
            if (!oCtrl) return [];
            if (typeof oCtrl.getSelectedKeys === "function") return oCtrl.getSelectedKeys() || [];
            if (typeof oCtrl.getSelectedKey === "function") {
                const sKey = oCtrl.getSelectedKey();
                return sKey ? [sKey] : [];
            }
            return [];
        },

        /* =========================================================== */
        /* OData $filter builder                                        */
        /* =========================================================== */
        _buildODataFilter: function () {
            const sBaseStatus = [
                "status_js eq 'Pending'",
                "status_js eq 'Approved'",
                "status_js eq 'Returned'",
                "status_js eq 'Revapprove'",
                "status_js eq 'Reversed'"
            ].join(" or ");

            let sStatusClause = "(" + sBaseStatus + ")";

            const sSelectedStatus = this._jobsheetStatusFilter;
            if (sSelectedStatus && sSelectedStatus !== "All") {
                const sOD = this._uiStatusToOData(sSelectedStatus);
                if (sOD) sStatusClause = `status_js eq '${sOD}'`;
            }

            let sFilter = sStatusClause;

            if (this._userEmail) {
                sFilter += ` and substringof('${this._userEmail}',approver)`;
            }

            if (this._activeFilters) {
                const oF = this._activeFilters;

                if (oF.searchQuery && oF.searchQuery.trim()) {
                    const sTerm = oF.searchQuery.trim();
                    const aSearchFields = [
                        `substringof('${sTerm}',jobs_no)`,
                        `substringof('${sTerm}',emp_no)`,
                        `substringof('${sTerm}',emp_name)`,
                        `substringof('${sTerm}',proj_no)`,
                        `substringof('${sTerm}',wbs_no)`,
                        `substringof('${sTerm}',network_no)`,
                        `substringof('${sTerm}',activity_no)`,
                        `substringof('${sTerm}',workorder_no)`,
                        `substringof('${sTerm}',dept_code)`,
                        `substringof('${sTerm}',emp_cocode)`,
                        `substringof('${sTerm}',approver_name)`,
                        `substringof('${sTerm}',sap_doc)`
                    ];
                    sFilter += ` and (${aSearchFields.join(" or ")})`;
                }

                if (oF.selectedProject && oF.selectedProject.length > 0) {
                    const aProjFilter = oF.selectedProject.map(p => `substringof('${p}',proj_no)`).join(" or ");
                    sFilter += ` and (${aProjFilter})`;
                }

                if (oF.selectedWBS && oF.selectedWBS.length > 0) {
                    const aWBSFilter = oF.selectedWBS.map(w => `substringof('${w}',wbs_no)`).join(" or ");
                    sFilter += ` and (${aWBSFilter})`;
                }

                if (oF.selectedNetwork && oF.selectedNetwork.length > 0) {
                    const aNetFilter = oF.selectedNetwork.map(n => `network_no eq '${n}'`).join(" or ");
                    sFilter += ` and (${aNetFilter})`;
                }

                if (oF.selectedActivity && oF.selectedActivity.length > 0) {
                    const aActFilter = oF.selectedActivity.map(a => `activity_no eq '${a}'`).join(" or ");
                    sFilter += ` and (${aActFilter})`;
                }

                if (oF.selectedWorkOrder && oF.selectedWorkOrder.length > 0) {
                    const aWOFilter = oF.selectedWorkOrder.map(w => `workorder_no eq '${w}'`).join(" or ");
                    sFilter += ` and (${aWOFilter})`;
                }

                if (oF.selectedCompany && oF.selectedCompany !== "all") {
                    sFilter += ` and emp_cocode eq '${oF.selectedCompany}'`;
                }

                if (oF.startDate && oF.endDate) {
                    sFilter += ` and ts_date ge datetime'${oF.startDate}T00:00:00'`;
                    sFilter += ` and ts_date le datetime'${oF.endDate}T23:59:59'`;
                } else if (oF.startDate) {
                    sFilter += ` and ts_date ge datetime'${oF.startDate}T00:00:00'`;
                } else if (oF.endDate) {
                    sFilter += ` and ts_date le datetime'${oF.endDate}T23:59:59'`;
                }
            }

            return sFilter;
        },

        _uiStatusToOData: function (sUiStatus) {
            const map = {
                "Pending": "Pending",
                "Approved": "Approved",
                "Returned": "Returned",
               "Reversal Approve": "Revapprove",
                "Reversed": "Reversed"
            };
            return map[sUiStatus] || null;
        },

        /* =========================================================== */
        /* STEP 1 — Fetch $count, then load the page                   */
        /* =========================================================== */
        _loadCountThenPage: function (bResetToPage1) {
            this.getView().setBusy(true);

            const sFilter = this._buildODataFilter();
            const sCountUrl = BASE_URL + ENTITY_PATH
                + "?$filter=" + encodeURIComponent(sFilter)
                + "&$count=true";

            fetch(sCountUrl, {
                headers: { "Authorization": AUTH_HEADER, "Content-Type": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    const iTotalItems = parseInt(data?.count || data?.d?.__count || 0, 10);
                    const oPagModel = this.getView().getModel("pagination");
                    const iItemsPerPage = oPagModel.getProperty("/itemsPerPage");
                    const iTotalPages = Math.max(1, Math.ceil(iTotalItems / iItemsPerPage));

                    oPagModel.setProperty("/totalItems", iTotalItems);
                    oPagModel.setProperty("/totalPages", iTotalPages);

                    if (bResetToPage1) {
                        oPagModel.setProperty("/currentPage", 1);
                    } else {
                        const iCurrent = oPagModel.getProperty("/currentPage");
                        if (iCurrent > iTotalPages) oPagModel.setProperty("/currentPage", iTotalPages);
                    }

                    const iCurrentPage = oPagModel.getProperty("/currentPage");
                    return this._fetchPage(sFilter, iCurrentPage, iItemsPerPage);
                })
                .catch(err => {
                    this.getView().setBusy(false);
                    MessageBox.error("Failed to load record count. Please try again.");
                });

            this._refreshKPICounts();
        },

        /* =========================================================== */
        /* STEP 2 — Fetch page rows with $top / $skip                  */
        /* =========================================================== */
        _fetchPage: function (sFilter, iCurrentPage, iPerPage) {
            const iSkip = (iCurrentPage - 1) * iPerPage;
            const sUrl = BASE_URL + ENTITY_PATH
                + "?$filter=" + encodeURIComponent(sFilter)
                + "&$top=" + iPerPage
                + "&$skip=" + iSkip
                + "&$orderby=jobs_no desc";


            return fetch(sUrl, {
                headers: { "Authorization": AUTH_HEADER, "Content-Type": "application/json" }
            })
                .then(r => r.json())
                .then(data => {
                    const aResults = data?.d?.results || [];
                    const aMapped = this._mapResults(aResults);

                    let sUserType = "EO";
                    if (aMapped.length > 0 && aMapped[0].empNo &&
                        aMapped[0].empNo.toLowerCase().startsWith("c")) {
                        sUserType = "RSC";
                    }

                    const oModel = this.getView().getModel();
                    oModel.setProperty("/paginatedJobSheets", aMapped);
                    oModel.setProperty("/userType", sUserType);

                    const oTable = this.byId("table_jobsheets");
                    if (oTable) oTable.removeSelections(true);
                    this.getView().getModel("ui").setProperty("/selectedCount", 0);
                })
                .catch(err => {
                    MessageBox.error("Failed to load Job Sheets. Please try again.");
                })
                .finally(() => {
                    this.getView().setBusy(false);
                });
        },

        _fetchCurrentPage: function () {
            this.getView().setBusy(true);
            const sFilter = this._buildODataFilter();
            const oPagModel = this.getView().getModel("pagination");
            this._fetchPage(
                sFilter,
                oPagModel.getProperty("/currentPage"),
                oPagModel.getProperty("/itemsPerPage")
            );
        },

        /* =========================================================== */
        /* KPI counts                                                   */
        /* =========================================================== */
        _refreshKPICounts: function () {
            const aStatuses = [
                { ui: "Pending", prop: "/pendingCount" },
                { ui: "Approved", prop: "/approvedCount" },
                { ui: "Returned", prop: "/rejectedCount" }
            ];

            aStatuses.forEach(({ ui, prop }) => {
                const sOD = this._uiStatusToOData(ui);
                let sFilter = `status_js eq '${sOD}'`;
                if (this._userEmail) sFilter += ` and substringof('${this._userEmail}',approver)`;

                const sUrl = BASE_URL + ENTITY_PATH
                    + "?$filter=" + encodeURIComponent(sFilter)
                    + "&$count=true";

                fetch(sUrl, { headers: { "Authorization": AUTH_HEADER } })
                    .then(r => r.json())
                    .then(data => {
                        const iCount = parseInt(data?.count || data?.d?.__count || 0, 10);
                        this.getView().getModel("kpi").setProperty(prop, iCount);
                    })
                    .catch(err => console.warn("KPI count failed:", ui, err));
            });
        },

        /* =========================================================== */
        /* Data Mapping                                                  */
        /* =========================================================== */
        _mapResults: function (aResults) {

    return aResults.map(item => {

        const status = (item.status_js || "").toUpperCase(); 

        return {
            jobsheetId: item.jobs_no || "",
            sapStatus: item.sap_status || "",
            empNo: item.emp_no || "",
            empName: item.emp_name || "",
            empCocodeName: item.emp_cocode_name || "",
            dept_code: item.dept_code || "",
            companyCode: (item.emp_cocode || "").trim(),
            date: this._formatODataDate(item.js_date),
            timeFrom: item.timefrom || "",
            timeTo: item.timeto || "",
            duration: this._moveMinusToFront(item.duration_hrs || ""),
            projectNo: (item.proj_no || "").trim(),
            wbs_no: (item.wbs_no || "").trim(),
            networkNo: item.network_no || "",
            activity_no: item.activity_no || "",
            workorder_no: item.workorder_no || "",

            status:
                status === "REVAPPROVE" ? "Reversal Approve" :
                status === "Reversed" ? "Reversed" :
                item.status_js || "",

            ot1_0: item?.ot1_0 || "0",
            ot1_5: item?.ot1_5 || "0",
            ot2_0: item?.ot2_0 || "0",
            ot3_0: item?.ot3_0 || "0",
            ot4_0: item?.ot4_0 || "0",
            approvedBy: item?.approver_name || "",
            approverEmail: item?.approver || "",
            approvedDate: this._formatODataDate(item.approved_date),
            documentNo: item?.sap_doc || "",
            reason: item.reason || "",
            workflowid: item.workflowid || "",
            poNumber: item.po_number || "",
            ts_date: this._formatODataDate(item?.ts_date) || "",
            work_th_break: item?.work_th_break
        };
    });
},

        _moveMinusToFront: function (v) {
            if (v === null || v === undefined || v === "") return v;
            let s = String(v).trim().replace(/\s+/g, "");
            let isNegative = false;

            if (/^\d+(\.\d+)?-$/.test(s)) {
                isNegative = true; s = s.slice(0, -1);
            } else if (/^-\d+(\.\d+)?$/.test(s)) {
                isNegative = true; s = s.slice(1);
            }

            const num = parseFloat(s);
            if (isNaN(num)) return v;
            return (isNegative ? "-" : "") + num.toFixed(2);
        },

        /* =========================================================== */
        /* Date Formatters                                              */
        /* =========================================================== */
        _formatODataDate: function (sDate) {
            if (!sDate || typeof sDate !== "string") return "";
            const m = sDate.match(/\d+/);
            if (!m) return "";
            return new Date(Number(m[0])).toLocaleDateString("en-GB").replace(/\//g, "-");
        },

        formatSapDateToDDMMYYYY: function (sSapDate) {
            return sSapDate || "";
        },

        formatWorkThroughBreak: function (sKey) {
            if (!sKey) return "";
            const map = {
                lunch_break: "Lunch Break",
                tea_break: "Tea Break",
                dinner_break: "Dinner Break",
                supper_break: "Supper Break"
            };
            return map[sKey] || sKey;
        },

        /* =========================================================== */
        /* Pagination                                                   */
        /* =========================================================== */
        onItemsPerPageChange: function (oEvent) {
            const iNew = parseInt(oEvent.getParameter("selectedItem").getKey(), 10);
            this.getView().getModel("pagination").setProperty("/itemsPerPage", iNew);
            this._loadCountThenPage(true);
        },

        onFirstPage: function () {
            this.getView().getModel("pagination").setProperty("/currentPage", 1);
            this._fetchCurrentPage();
        },

        onPreviousPage: function () {
            const oPagModel = this.getView().getModel("pagination");
            const iCurrent = oPagModel.getProperty("/currentPage");
            if (iCurrent > 1) {
                oPagModel.setProperty("/currentPage", iCurrent - 1);
                this._fetchCurrentPage();
            }
        },

        onNextPage: function () {
            const oPagModel = this.getView().getModel("pagination");
            const iCurrent = oPagModel.getProperty("/currentPage");
            const iTotal = oPagModel.getProperty("/totalPages");
            if (iCurrent < iTotal) {
                oPagModel.setProperty("/currentPage", iCurrent + 1);
                this._fetchCurrentPage();
            }
        },

        onLastPage: function () {
            const oPagModel = this.getView().getModel("pagination");
            oPagModel.setProperty("/currentPage", oPagModel.getProperty("/totalPages"));
            this._fetchCurrentPage();
        },

        onPageNumberChange: function (oEvent) {
            const oPagModel = this.getView().getModel("pagination");
            let iNewPage = parseInt(oEvent.getParameter("value"), 10);
            const iTotalPages = oPagModel.getProperty("/totalPages");

            if (isNaN(iNewPage) || iNewPage < 1) iNewPage = 1;
            else if (iNewPage > iTotalPages) iNewPage = iTotalPages;

            oPagModel.setProperty("/currentPage", iNewPage);
            this._fetchCurrentPage();
        },

        /* =========================================================== */
        /* Panel Filters — Apply / Clear                                */
        /* =========================================================== */
        onApplyFilters: function () {
            const oF = this.getView().getModel("filter").getData();

            const aSelectedProjects = [...this._selectedProjectKeys];

            // Token-based multi-selects
            const aSelectedWBS = [...this._selectedWBSKeys];
            const aSelectedNetwork = [...this._selectedNetworkKeys];
            const aSelectedActivity = [...this._selectedActivityKeys];
            const aSelectedWO = [...this._selectedWorkOrderKeys];

            const oStatusBox = this.byId("cbStatusFilter");
            const sStatus = oStatusBox ? (oStatusBox.getSelectedKey() || "All") : "All";
            this._jobsheetStatusFilter = sStatus;

            const sSearch = (oF.searchQuery || "").trim();
            this._jobsheetSearchQuery = sSearch;

            this._activeFilters = {
                searchQuery: sSearch,
                selectedProject: aSelectedProjects,
                selectedWBS: aSelectedWBS,
                selectedNetwork: aSelectedNetwork,
                selectedActivity: aSelectedActivity,
                selectedWorkOrder: aSelectedWO,
                selectedCompany: oF.selectedCompany || "all",
                startDate: oF.startDate || "",
                endDate: oF.endDate || ""
            };

            this._loadCountThenPage(true);
        },

        onClearFilters: function () {
            const oFilterModel = this.getView().getModel("filter");

            // Clear all token-based MultiInputs (including Project)
            this._clearMultiInput("miProject", "/projectSuggestions", "/projectSearching", this._selectedProjectKeys, "_projectDebounce");
            this._clearMultiInput("miWBS", "/wbsSuggestions", "/wbsSearching", this._selectedWBSKeys, "_wbsDebounce");
            this._clearMultiInput("miNetwork", "/networkSuggestions", "/networkSearching", this._selectedNetworkKeys, "_networkDebounce");
            this._clearMultiInput("miActivity", "/activitySuggestions", "/activitySearching", this._selectedActivityKeys, "_activityDebounce");
            this._clearMultiInput("miWorkOrder", "/workOrderSuggestions", "/workOrderSearching", this._selectedWorkOrderKeys, "_workOrderDebounce");

            // Reset filter model values
            oFilterModel.setProperty("/selectedCompany", "all");
            oFilterModel.setProperty("/searchQuery", "");
            oFilterModel.setProperty("/startDate", "");
            oFilterModel.setProperty("/endDate", "");

            const oCompanyBox = this.byId("cbCompany");
            if (oCompanyBox) oCompanyBox.setSelectedKey("all");

            const oStatusBox = this.byId("cbStatusFilter");
            if (oStatusBox) oStatusBox.setSelectedKey("All");

            const oSearch = this.byId("uid_search_jobsheet");
            if (oSearch) oSearch.setValue("");

            this._activeFilters = null;
            this._jobsheetStatusFilter = "All";
            this._jobsheetSearchQuery = "";

            this._loadCountThenPage(true);
        },

        /* =========================================================== */
        /* KPI Tile press handlers                                      */
        /* =========================================================== */
        onTilePressPending: function () { this._filterByStatus("Pending"); },
        onTilePressApproved: function () { this._filterByStatus("Approved"); },
        onTilePressRejected: function () { this._filterByStatus("Returned"); },

        _filterByStatus: function (sStatus) {
            this._jobsheetStatusFilter = sStatus;
            const oStatusBox = this.byId("cbStatusFilter");
            if (oStatusBox) oStatusBox.setSelectedKey(sStatus);

            if (!this._activeFilters) {
                this._activeFilters = {
                    searchQuery: "",
                    selectedProject: [],
                    selectedWBS: [],
                    selectedNetwork: [],
                    selectedActivity: [],
                    selectedWorkOrder: [],
                    selectedCompany: "all",
                    startDate: "",
                    endDate: ""
                };
            }
            this._loadCountThenPage(true);
        },

        /* =========================================================== */
        /* Selection Control                                            */
        /* =========================================================== */
        _controlSelectableRows: function () {
            const oTable = this.byId("table_jobsheets");
            if (!oTable) return;
            oTable.getItems().forEach(i => {
                const oCtx = i.getBindingContext();
                if (oCtx) {
                    const sStatus = oCtx.getProperty("status");
                    if (sStatus !== "Pending" && sStatus !== "Reversal Approve") {
                        i.setSelected(false);
                    }
                }
            });
        },

        onSelectionChange: function (oEvent) {
            const oTable = oEvent.getSource();
            let iValidCount = 0;

            oTable.getItems().forEach(item => {
                const oCtx = item.getBindingContext();
                if (!oCtx) return;

                const sStatus = oCtx.getProperty("status");
                const bSelectable = sStatus === "Pending" || sStatus === "Reversal Approve";

                if (!bSelectable && item.getSelected()) {
                    item.setSelected(false);
                    return;
                }
                if (bSelectable && item.getSelected()) iValidCount++;
            });

            this.getView().getModel("ui").setProperty("/selectedCount", iValidCount);
        },

        /* =========================================================== */
        /* Formatters                                                   */
        /* =========================================================== */
        formatPendingValueColor: function (iValue) {
            const v = Number(iValue) || 0;
            if (v === 0) return "Neutral";
            if (v < 5) return "Critical";
            return "Error";
        },

        formatPendingIndicator: function (iValue) {
            return (Number(iValue) || 0) > 0 ? "Up" : "None";
        },

        formatStatusState: function (s) {
            if (!s) return "None";
            switch (s.toLowerCase()) {
                case "approved": return "Success";
                case "pending": return "Information";
                case "returned": return "Error";
                case "reversal approve": return "Warning";
                case "reversed": return "Success";
                default: return "None";
            }
        },

        /* =========================================================== */
        /* Row navigation                                               */
        /* =========================================================== */
        onJobsheetApprove: function (oEvent) {
            const oRowData = oEvent.getSource().getBindingContext().getObject();
            if (oRowData.status === "Pending" || oRowData.status === "Reversal Approve") {
                sessionStorage.setItem("status", oRowData.status);
                this.getOwnerComponent().getRouter().navTo("JobsheetPage", {
                    instanceId: oRowData.workflowid, status: oRowData.status
                });
            } else {
                MessageBox.error("Only Pending or Reversal Approve jobsheets can be processed");
            }
        },

        onJobsheetView: function (oEvent) {
            const oRowData = oEvent.getSource().getBindingContext().getObject();
            sessionStorage.setItem("status", oRowData.status);
            this.getOwnerComponent().getRouter().navTo("JobsheetViewPage", {
                instanceId: oRowData.workflowid, status: oRowData.status
            });
        },

        onPressWorkflowLogs: function (oEvent) {
            const oRowData = oEvent.getSource().getBindingContext().getObject();
            sessionStorage.setItem("status", oRowData.status);
            this.getOwnerComponent().getRouter().navTo("WorkflowLogs", {
                instanceId: oRowData.workflowid, status: oRowData.status
            });
        },

        /* =========================================================== */
        /* Selection validation                                         */
        /* =========================================================== */
        _validateSelection: function (aSelectedItems) {
            const aStatuses = aSelectedItems.map(i => i.getBindingContext().getProperty("status"));
            const uniqueStatuses = [...new Set(aStatuses)];

            if (uniqueStatuses.includes("Pending") && uniqueStatuses.includes("Reversal Approve")) {
                return { valid: false, message: "Cannot mix 'Pending' and 'Reversal Approve' jobsheets. Please select only one type." };
            }
            if (uniqueStatuses.length === 1 && uniqueStatuses[0] === "Pending") {
                return { valid: true, mode: "Pending" };
            }
            if (uniqueStatuses.length === 1 && uniqueStatuses[0] === "Reversal Approve") {
                return { valid: true, mode: "Reversal Approve" };
            }
            return { valid: false, message: "Invalid selection. Please select only 'Pending' or 'Reversal Approve' jobsheets." };
        },

        /* =========================================================== */
        /* Approve / Return entry points                                */
        /* =========================================================== */
        onApprove: async function () {
            const oTable = this.byId("table_jobsheets");
            const aSelectedItems = oTable.getSelectedItems();

            if (!aSelectedItems.length) { MessageToast.show("Please select at least one jobsheet"); return; }

            const validation = this._validateSelection(aSelectedItems);
            if (!validation.valid) { MessageBox.error(validation.message); return; }

            await this._processApprovalFlow("APPROVE", "", aSelectedItems, validation.mode);
        },

       onReject: function () {
    const oTable = this.byId("table_jobsheets");
    const aSelectedItems = oTable.getSelectedItems();

    if (!aSelectedItems.length) {
        MessageToast.show("Please select at least one jobsheet");
        return;
    }

    const validation = this._validateSelection(aSelectedItems);
    if (!validation.valid) {
        MessageBox.error(validation.message);
        return;
    }

    // Block return for Reversal Approve
    if (validation.mode === "Reversal Approve") {
        MessageBox.error("Jobsheets with status 'Reversal Approve' cannot be returned. Only approval is allowed.");
        return;
    }

    this._openRemarkDialog("RETURN", aSelectedItems, validation.mode);
},

        /* =========================================================== */
        /* Remark dialog                                                */
        /* =========================================================== */
        _openRemarkDialog: function (sMode, aSelectedItems, sSelectionMode) {
            if (!this._oRemarkDialog) {
                this._oRemarkInput = new sap.m.TextArea({
                    width: "100%", rows: 3, placeholder: "Enter remarks"
                });

                this._oRemarkDialog = new sap.m.Dialog({
                    title: "Return Jobsheet(s)",
                    content: [
                        new sap.m.Label({ text: "Remarks" }),
                        this._oRemarkInput
                    ],
                    beginButton: new sap.m.Button({
                        text: "Submit", type: "Emphasized",
                        press: async () => {
                            const sRemark = this._oRemarkInput.getValue().trim();
                            if (!sRemark) { MessageBox.error("Return remark is mandatory"); return; }
                            this._oRemarkDialog.close();
                            await this._processApprovalFlow(
                                "RETURN", sRemark,
                                this._remarkSelectedItems,
                                this._remarkSelectionMode
                            );
                        }
                    }),
                    endButton: new sap.m.Button({
                        text: "Cancel", press: () => this._oRemarkDialog.close()
                    }),
                    afterClose: () => this._oRemarkInput.setValue("")
                });

                this.getView().addDependent(this._oRemarkDialog);
            }

            this._remarkSelectedItems = aSelectedItems;
            this._remarkSelectionMode = sSelectionMode;
            this._oRemarkDialog.open();
        },

        /* =========================================================== */
        /* Core approval / return flow                                  */
        /* =========================================================== */
       _processApprovalFlow: async function (sMode, sRemark, aSelectedItems, sSelectionMode) {
    this.getView().setBusy(true);

    const aSucceeded = [];
    const aFailed    = [];

    for (let i = 0; i < aSelectedItems.length; i++) {
        const oItem       = aSelectedItems[i];
        const oCtx        = oItem.getBindingContext();
        const sWorkflowId = oCtx.getProperty("workflowid");
        const sJobsheetId = oCtx.getProperty("jobsheetId");

        if (!sWorkflowId) {
            aFailed.push({ id: sJobsheetId || ("row " + (i + 1)), reason: "Missing workflow ID" });
            continue;
        }

        try {
            const oContextData = await this._loadContext(sWorkflowId);
            const oPayload = sMode === "APPROVE"
                ? this._buildApprovePayload(oContextData, sRemark, sSelectionMode)
                : this._buildRejectPayload(oContextData, sRemark);

            await this._completeTask(sWorkflowId, oPayload);
            aSucceeded.push(sJobsheetId || sWorkflowId);

        } catch (err) {
            console.error("Failed for jobsheet", sJobsheetId, err);
            aFailed.push({ id: sJobsheetId || sWorkflowId, reason: err.message || "Unknown error" });
        }
    }

    this.getView().setBusy(false);

    const sActionText = sMode === "APPROVE" ? "approved" : "returned";

    if (aFailed.length === 0) {
        // ── All succeeded ──
        MessageBox.success(
            aSucceeded.length + " jobsheet(s) " + sActionText + " successfully.",
            {
                title: sMode === "APPROVE" ? "Approved" : "Returned",
                actions: [MessageBox.Action.OK],
                onClose: () => {
                    this.getView().setBusy(true);
                    setTimeout(() => { this._loadCountThenPage(false); }, 3000);
                }
            }
        );

    } else if (aSucceeded.length === 0) {
        // ── All failed ──
        const sFailList = aFailed.map(f => "• " + f.id + " (" + f.reason + ")").join("\n");
        MessageBox.error(
            "All jobsheets failed to process:\n\n" + sFailList,
            { title: "Processing Failed" }
        );

    } else {
        // ── Partial success ──
        const sSuccessList = aSucceeded.join(", ");
        const sFailList    = aFailed.map(f => "• " + f.id + " (" + f.reason + ")").join("\n");

        MessageBox.warning(
            aSucceeded.length + " jobsheet(s) " + sActionText + " successfully: " + sSuccessList +
            "\n\n" + aFailed.length + " jobsheet(s) failed:\n" + sFailList +
            "\n\nFailed jobsheets can be retried.",
            {
                title: "Partial Success",
                actions: [MessageBox.Action.OK],
                onClose: () => {
                    this.getView().setBusy(true);
                    setTimeout(() => { this._loadCountThenPage(false); }, 3000);
                }
            }
        );
    }
},

        /* =========================================================== */
        /* Workflow context loader                                      */
        /* =========================================================== */
        _loadContext: async function (instanceId) {
            const token = await this._getAccessToken();

            const res = await fetch(
                `${WF_BASE}/workflow-instances/${instanceId}/context`,
                { method: "GET", headers: { Authorization: "Bearer " + token, Accept: "application/json" } }
            );

            if (!res.ok) throw new Error("Failed to load workflow context");

            const ctx = await res.json();
            if (!ctx.form_jobsheet_1) throw new Error("form_jobsheet_1 missing in context");

            return Object.assign({}, ctx.form_jobsheet_1);
        },

        /* =========================================================== */
        /* Payload builders                                             */
        /* =========================================================== */
        _buildApprovePayload: function (d, remark, sSelectionMode) {
            const sFinalStatus = sSelectionMode === "Reversal Approve" ? "Reversed" : "Approved";
            return {
                status: "COMPLETED", decision: "submit",
                context: {
                    employeeNumber: d.employeeNumber,
                    employeeName: d.employeeName,
                    date: d.date,
                    day: d.day,
                    departmentCode: d.departmentCode,
                    departmentName: d.departmentName,
                    companyCode: d.companyCode,
                    publicHoliday: d.publicHoliday || "",
                    jobsheetNumber: d.jobsheetID || d.jobsheetNumber,
                    timeFrom: d.timeFrom,
                    timeTo: d.timeTo,
                    duration: String(d.duration),
                    assignmentType: d.assignmentType,
                    projectNo: d.projectNo,
                    wBSNo: d.wBSNo,
                    networkNo: d.networkNo,
                    activityNo: d.activityNo,
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedBy: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedTime: new Date().toTimeString().split(' ')[0],
                    jobsheetApproveRequest: "1",
                    commentsFromApprover: remark,
                    approvedDate: this._getODataNow(),
                    status_1: sFinalStatus,
                    timesheetDate: d.tsDate,
                    poNumber: d.poNumber || "",
                    workflowLogs: [
                        ...(d.workflowLogs || []),
                        {
                            comment: remark,
                            date_1: new Date().toISOString(),
                            status_2: sFinalStatus,
                            email: this._userEmail || sessionStorage.getItem("email") || ""
                        }
                    ]
                }
            };
        },

        _buildRejectPayload: function (d, remark) {
            return {
                status: "COMPLETED", decision: "submit",
                context: {
                    employeeNumber: d.employeeNumber,
                    employeeName: d.employeeName,
                    date: d.date,
                    day: d.day,
                    departmentCode: d.departmentCode,
                    departmentName: d.departmentName,
                    companyCode: d.companyCode,
                    publicHoliday: d.publicHoliday || "",
                    jobsheetNumber: d.jobsheetID || d.jobsheetNumber,
                    timeFrom: d.timeFrom,
                    timeTo: d.timeTo,
                    duration: String(d.duration),
                    assignmentType: d.assignmentType,
                    projectNo: d.projectNo,
                    wBSNo: d.wBSNo,
                    networkNo: d.networkNo,
                    activityNo: d.activityNo,
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedBy: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedTime: new Date().toTimeString().split(' ')[0],
                    jobsheetApproveRequest: "2",
                    commentsFromApprover: remark,
                    approvedDate: this._getODataNow(),
                    status_1: "Returned",
                    timesheetDate: d.tsDate,
                    poNumber: d.poNumber || "",
                    workflowLogs: [
                        ...(d.workflowLogs || []),
                        {
                            comment: remark,
                            date_1: new Date().toISOString(),
                            status_2: "Returned",
                            email: this._userEmail || sessionStorage.getItem("email") || ""
                        }
                    ]
                }
            };
        },

        /* =========================================================== */
        /* Complete workflow task                                       */
        /* =========================================================== */
        _completeTask: async function (workflowInstanceId, payload) {
            const token = await this._getAccessToken();

            const list = await fetch(
                `${WF_BASE}/task-instances?workflowInstanceId=${workflowInstanceId}`,
                { headers: { Authorization: "Bearer " + token } }
            ).then(r => r.json());

            if (!list.length) throw new Error("No task found for workflow");

            const taskId = list[list.length - 1].id;

            const res = await fetch(`${WF_BASE}/task-instances/${taskId}`, {
                method: "PATCH",
                headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            if (!res.ok) throw new Error("Failed to complete task");
        },

        /* =========================================================== */
        /* Token helper                                                 */
        /* =========================================================== */
        _getAccessToken: async function () {
            const res = await fetch(TOKEN_URL, {
                method: "POST",
                headers: {
                    Authorization: "Basic " + btoa(CLIENT_ID + ":" + CLIENT_SECRET),
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: "grant_type=client_credentials"
            });
            if (!res.ok) throw new Error("Token fetch failed");
            return (await res.json()).access_token;
        },

        _getODataNow: function () {
            return "/Date(" + Date.now() + ")/";
        }

    });
});