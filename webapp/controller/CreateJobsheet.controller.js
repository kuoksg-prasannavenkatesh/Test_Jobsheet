sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "kuokjobsheet/utils/SaveSubmitHandler",
    "kuokjobsheet/utils/ShiftMasterValidator",
    "kuokjobsheet/utils/JobsheetTimeValidator",
    "sap/base/util/UriParameters",
    "kuokjobsheet/model/api",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator"
], function (Controller, JSONModel, MessageToast, MessageBox, SaveSubmitHandler, ShiftMasterValidator, JobsheetTimeValidator, UriParameters, API) {
    "use strict";

    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS = API.PASSWORD;
    const PROXY_BASE = API.BASE_URL;

    return Controller.extend("kuokjobsheet.controller.CreateJobsheet", {

        _dropdownConfig: {
            maxItems: 1000,
            enableSorting: true,
            useServerSideSorting: true
        },

        /************************************************************
         * Lifecycle
         ************************************************************/
        onInit: function () {

            //   SAPUI5 way to read URL parameters
            const oUriParams = UriParameters.fromQuery(window.location.search);

            this._userRole = oUriParams.get("role") || "";
            this._userEmail = oUriParams.get("email") || "";

            this._initModels();

            //   SET ROLE IN MODEL (MISSING PIECE)

            sessionStorage.setItem("UserRole", this._userRole);

            var oRouter = this.getOwnerComponent().getRouter();
            var oRoute = oRouter.getRoute("CreateJobsheet");

            if (oRoute) {
                oRoute.attachPatternMatched(this._onRouteMatched, this);
            } else {
                this._loadFreshData().catch(err => console.error("Error loading fresh data:", err));
            }

            this.getView().getModel().setProperty("/userRole", this._userRole);
        },

        _onRouteMatched: function (oEvent) {
            var oArgs = oEvent.getParameter("arguments");
            var timestamp = oArgs.timestamp || new Date().getTime();
            this._loadFreshData().catch(err => console.error("Error loading fresh data:", err));
        },

       _loadFreshData: async function () {
    const sRole = this._userRole;
    this._initModels();
    this.getView().getModel().setProperty("/userRole", sRole);

    // Step 1: Read session storage and populate selectedTimesheet in model
    // Must be FIRST - shift master needs day and shiftCode from here
    this._applyTimesheetFromSession();

    // Step 2: Now shift master can correctly read day/shiftCode
    await this._loadShiftMasterData();

    this._completeReset();

    // Step 3: Load existing jobsheets from backend and wait for completion
    await this._loadExistingJobsheetsFromSession();

    // Step 4: Only now add blank row if list is genuinely empty
    this._ensureDefaultJobsheet();

    // Step 5: Load dropdowns (non-blocking)
    this._loadProjects();
 
    this._loadCompanies();
    this._loadDepartments();
},

        onExit: function () {
            var oRouter = this.getOwnerComponent().getRouter();
            var oRoute = oRouter.getRoute("CreateJobsheet");
            if (oRoute) {
                oRoute.detachPatternMatched(this._onRouteMatched, this);
            }
        },

        onBeforeRendering: function () {
            var oModel = this.getView().getModel();
            if (oModel) {
                oModel.refresh(true);
            }
        },

        /************************************************************
         * Load Existing Jobsheets
         ************************************************************/
        _loadExistingJobsheets: async function (timesheetData, url) {
            var that = this;
            var paginatedUrl = url.includes('?') ? url + '&$top=1000' : url + '?$top=1000';
          

            try {
                const response = await fetch(paginatedUrl, {
                    method: "GET",
                    headers: {
                        "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                        "Accept": "application/json"
                    }
                });

                if (!response.ok) throw new Error("API Error: " + response.status);

                const oData = await response.json();
                var aResults = oData?.d?.results || [];

                // Sort by time from (earliest to latest)
                aResults.sort(function (a, b) {
                    var timeA = a.timefrom || "00:00:00";
                    var timeB = b.timefrom || "00:00:00";
                    return timeA.localeCompare(timeB);
                });

                var aFormatted = [];

                for (var i = 0; i < aResults.length; i++) {
                    var item = aResults[i];

                    // Parse date
                    var dateMatch = item.js_date ? item.js_date.match(/\d+/) : null;
                    var formattedDate = "";

                    if (dateMatch) {
                        var timestamp = parseInt(dateMatch[0]);
                        var dateObj = new Date(timestamp);
                        var day = String(dateObj.getDate()).padStart(2, '0');
                        var month = String(dateObj.getMonth() + 1).padStart(2, '0');
                        var year = dateObj.getFullYear();
                        formattedDate = day + "-" + month + "-" + year;
                    }

                    // Determine project type
                    var projectType = 0;
                    if (item.workorder_no && item.workorder_no.trim() !== "") {
                        projectType = 1;
                    }

                    // Advanced Status-Based Editability Logic
                    var status = item.status_js || "";
                    var normalizedStatus = status.toUpperCase();
                    var isEditable = !status || status === "" || status.toLowerCase() === "draft" || status === "Returned";
                    var isReadOnly = status === "Approved" ||
                        status === "Pending" ||
                        status === "REVAPPROVE" ||
                        status === "Reversal Approve" ||
                        status === "REVERSED";

                    var formattedItem = {
                        jobsheetNo: i + 1,
                        uniqueJobsheetNo: item.jobs_no || "",
                        timeFrom: item.timefrom || "",
                        timeTo: item.timeto || "",
                        duration: 0, // Will be calculated via API
                        projectType: projectType,
                        project: item.proj_no || "",
                        wbsNo: item.wbs_no || "",
                        networkNo: item.network_no || "",
                        activityNo: item.activity_no || "",
                        workOrderNo: item.workorder_no || "",
                        workflowInstanceId: item.workflowid || "",
                        taskInstanceId: "",
                      status:
    normalizedStatus === "DRAFT" ? "Draft" :
    normalizedStatus === "REVAPPROVE" ? "Reversal Approve" :
    normalizedStatus === "REVERSED" ? "Reversed" :
    normalizedStatus === "APPROVED" ? "Approved" :
    normalizedStatus === "PENDING" ? "Pending" :
    status || "",
                        statusBadgeState: that.getStatusBadgeState(status),
                        statusLabel: that.formatStatusLabel(status),
                        isEditable: isEditable,
                        isReadOnly: isReadOnly,
                        sapStatus: item.sap_status || "",
                        employeeNo: item.emp_no || "",
                        employeeName: item.emp_name || "",
                        date: formattedDate,
                        approvedBy: item.approver || "",
                        reason: item.reason || "",
                        deptCode: item.dept_code || "",
                        companyCode: item.emp_cocode || "",
                        dayJs: item.day_js || "",
                        publicHoliday: item.pub_holiday || "",
                        ponumber: item.po_number || "",
                        workThroughBreak: item.work_th_break || "",
                        rowDropdowns: {
                            wbs: [],
                            network: [],
                            activity: []
                        }
                    };

                    aFormatted.push(formattedItem);
                }


                // Set data in model immediately
                that.getView().getModel().setProperty("/tempJobsheets", aFormatted);
                that.getView().getModel().setProperty("/jobsheetRecords_original", aFormatted);
                that.getView().getModel().setProperty("/filteredJobsheetRecords", aFormatted);
                that.getView().getModel().refresh(true);


                // Update last record time
                if (aFormatted.length > 0) {
                    var lastRecord = aFormatted[aFormatted.length - 1];
                    that.getView().getModel().setProperty("/lastRecordTimeTo", lastRecord.timeTo);
                }

                //   Calculate durations using API for each jobsheet

                for (let j = 0; j < aFormatted.length; j++) {
                    const jobsheet = aFormatted[j];

                    if (jobsheet.timeFrom && jobsheet.timeTo) {

                        try {
                            await that._callCalculateHoursAPI(jobsheet);
                            that.getView().getModel().setProperty("/tempJobsheets/" + j + "/duration", jobsheet.duration);
                        } catch (apiError) {
                            console.error("Calculate Hours API Error for jobsheet #" + jobsheet.jobsheetNo + ":", apiError);
                        }
                    }
                }


                // Final model update
                that.getView().getModel().setProperty("/tempJobsheets", aFormatted);
                that.getView().getModel().refresh(true);

                // Calculate summary
                that._recalculateSummary();

                // Load dependent dropdowns
                await that._loadDependentDropdownsForExisting(aFormatted);


            } catch (err) {
                console.error("Jobsheet Load Error:", err);
                sap.m.MessageToast.show("Failed to load existing jobsheets: " + err.message);
            }
        },

        _loadDependentDropdownsForExisting: async function (jobsheets) {
            const oModel = this.getView().getModel();

            const promises = jobsheets.map(async (js) => {
                //   This will automatically use IMHR API if project is IMHR
                if (js.project) {
                    await this._loadWBSForRow(js);
                }
                if (js.wbsNo) {
                    await this._loadNetworkForRow(js);
                }
                if (js.networkNo) {
                    await this._loadActivityForRow(js);
                }
            });

            await Promise.all(promises);
            oModel.refresh(true);
        },

        /**
         * Handle PO Number input change (RSC role)
         */
        onPoNumberInputChange: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext();
            var oItem = oCtx.getObject();
            var oModel = this.getView().getModel();

            // 🔒 Read-only protection
            if (oItem.isReadOnly) {
                MessageBox.warning(
                    "This jobsheet is " + oItem.statusLabel +
                    " and cannot be modified.\nOnly Draft or Returned jobsheets can be edited.",
                    { title: "Read-Only Status" }
                );
                oModel.refresh(true);
                return;
            }

            if (oItem.isEditable === false) {
                MessageBox.warning("Cannot modify " + oItem.status + " jobsheet.");
                oModel.refresh(true);
                return;
            }

            //   Correct field update
            var sValue = oEvent.getParameter("value");
            oItem.ponumber = sValue;

            // Reset save/submit flags
            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            oModel.refresh(true);

        },


        _loadWBSForRow: async function (oRow) {
            var oModel = this.getView().getModel();
            var userRole = oModel.getProperty("/userRole");
            let company = JSON.parse(sessionStorage.getItem("timesheetData"))?.companyCode || "";

            if (userRole === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
                company = sessionStorage.getItem("SubconJobsheetCompanyCode") || "";
            }

            //   NEW: Check if project is IMHR
            const isIMHR = oRow.project === "IMHR";

            let url;
            if (isIMHR) {
                //   Use special IMHR API
                url = `${PROXY_BASE}${API.WBS_IMHR}?$filter=pspid eq 'IMHR' and werks eq '${company}'&$orderby=posid asc`;
            } else {
                //   Use standard WBS API
                url = `${PROXY_BASE}${API.WBS}?$filter=pspid eq '${oRow.project}' and werks eq '${company}'&$orderby=posid asc`;
            }

            try {
                const res = await fetch(url, {
                    headers: {
                        Authorization: "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                        Accept: "application/json"
                    }
                });

                if (!res.ok) {
                    throw new Error(`WBS API failed: ${res.status}`);
                }

                const data = await res.json();

                oRow.rowDropdowns.wbs = (data.d?.results || []).map(i => ({
                    key: i.posid,
                    text: `${i.posid} - ${i.post1_wbs || ""}`
                }));


            } catch (error) {
                console.error("Error loading WBS:", error);
                oRow.rowDropdowns.wbs = [];
            }
        },

        _loadNetworkForRow: async function (oRow) {
            const url = `${PROXY_BASE}${API.NETWORK_BY_WBS}?$filter=posid eq '${oRow.wbsNo}'&$orderby=aufnr asc`;

            const res = await fetch(url, {
                headers: {
                    Authorization: "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    Accept: "application/json"
                }
            });

            const data = await res.json();

            oRow.rowDropdowns.network = (data.d?.results || []).map(i => ({
                key: i.aufnr,
                text: `${i.aufnr} - ${i.ktext || ""}`
            }));
        },

        _loadActivityForRow: async function (oRow) {
            const url = `${PROXY_BASE}${API.ACTIVITY_BY_NETWORK}?$filter=aufnr eq '${oRow.networkNo}'&$orderby=vornr asc`;

            const res = await fetch(url, {
                headers: {
                    Authorization: "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    Accept: "application/json"
                }
            });

            const data = await res.json();

            oRow.rowDropdowns.activity = (data.d?.results || []).map(i => ({
                key: i.vornr,
                text: `${i.vornr} - ${i.ltxa1 || ""}`
            }));
        },

        _ensureDefaultJobsheet: function () {
            var oModel = this.getView().getModel();
            var aList = oModel.getProperty("/tempJobsheets") || [];


            if (aList.length === 0) {

                var shiftData = oModel.getProperty("/shiftData");
                var defaultTimeFrom = "";

                if (shiftData) {
                    defaultTimeFrom = shiftData.norStartTime;
                } else {
                    defaultTimeFrom = oModel.getProperty("/defaultTimeFrom") || "07:00:00";
                }

                var defaultJobsheet = {
                    jobsheetNo: 1,
                    uniqueJobsheetNo: "",
                    timeFrom: defaultTimeFrom,
                    timeTo: "",
                    duration: 0,
                    projectType: 0,
                    project: "",
                    wbsNo: "",
                    networkNo: "",
                    activityNo: "",
                    workOrderNo: "",
                    workflowInstanceId: "",
                    taskInstanceId: "",
                    status: "",
                    isEditable: true,
                    workThroughBreak: ""
                };

                aList.push(defaultJobsheet);
                oModel.setProperty("/tempJobsheets", aList);
                oModel.refresh(true);

            }
        },

        /************************************************************
         * Complete Reset
         ************************************************************/
        _completeReset: function () {

            var oModel = this.getView().getModel();

            oModel.setProperty("/allocatedHours", 0);
            var availableHours = oModel.getProperty("/availableHours") || 0;
            oModel.setProperty("/remainingHours", availableHours);
            oModel.setProperty("/totalHoursUsed", 0);
            oModel.setProperty("/allocationStatus", availableHours > 0 ? "Not Allocated" : "");
            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            oModel.setProperty("/project", []);
            oModel.setProperty("/wbsNumbers", []);
            oModel.setProperty("/networkNumbers", []);
            oModel.setProperty("/activityNumbers", []);
            oModel.setProperty("/workOrderNumbers", []);

        },

        /************************************************************
         * Model Initialization
         ************************************************************/
        _initModels: function () {

            var oModel = new JSONModel({
                selectedTimesheet: {},
                tempJobsheets: [],
                jobsheetRecords_original: [],
                filteredJobsheetRecords: [],
                availableHours: 0,
                allocatedHours: 0,
                remainingHours: 0,
                allocationStatus: "",
                totalHoursUsed: 0,
                defaultTimeFrom: "",
                minTimeFrom: "",
                lastRecordTimeTo: "",
                isSaved: false,
                submitEnabled: false,
                project: [],
                wbsNumbers: [],
                networkNumbers: [],
                activityNumbers: [],
                workOrderNumbers: [],
                companyList: [],
                departmentList: [],
                selectedCompany: "",
                selectedDepartment: "",
                rowDropdowns: {
                },
                shiftData: null,
                isLoading: false,
                userRole: "",
                workThroughBreakOptions: [
                    { key: "", text: "" },
                    { key: "BREAKFAST", text: "Breakfast" },
                    { key: "lunch_break", text: "Lunch Break" },
                    { key: "tea_break", text: "Tea Break" },
                    { key: "dinner_break", text: "Dinner Break" },
                    { key: "supper_break", text: "Supper Break" }
                ],
                showWorkThroughBreak: false
            });

           oModel.setSizeLimit(1000000000);
            this.getView().setModel(oModel);

        },


        /************************************************************
         * Session Storage: Selected Timesheet
         ************************************************************/
       // Part 1: Just reads session and sets timesheet data in model (no API calls)
_applyTimesheetFromSession: function () {
    var oModel = this.getView().getModel();
    var sData = null;

    try {
        sData = window.sessionStorage.getItem("timesheetData");
    } catch (e) {
        console.error("sessionStorage error:", e);
    }

    var oTimesheet = {};
    if (sData) {
        try {
            oTimesheet = JSON.parse(sData) || {};
        } catch (e) {
            console.error("Invalid JSON in sessionStorage:", e);
            oTimesheet = {};
        }
    } else {
        console.warn("No timesheetData found in sessionStorage!");
    }

    // Map all fields
    oTimesheet.timesheetId = oTimesheet.timesheetId || "";
    oTimesheet.employeeCardNum = oTimesheet.employeeCardNum || "";
    oTimesheet.status = oTimesheet.status || "";
    oTimesheet.employeeNo = oTimesheet.employeeNo || "";
    oTimesheet.employeeName = oTimesheet.employeeName || "";
    oTimesheet.companyCode = oTimesheet.companyCode || "";
    oTimesheet.companyName = oTimesheet.companyName || "";
    oTimesheet.skillSetCode = oTimesheet.skillSetCode || "";
    oTimesheet.departmentCode = oTimesheet.departmentCode || "";
    oTimesheet.departmentName = oTimesheet.departmentName || "";
    oTimesheet.costCentreCode = oTimesheet.costCentreCode || "";
    oTimesheet.costCentreName = oTimesheet.costCentreName || "";
    oTimesheet.otGroupCode = oTimesheet.otGroupCode || "";
    oTimesheet.clockDate = oTimesheet.clockDate || "";
    oTimesheet.day = oTimesheet.day || "";
    oTimesheet.shiftCode = oTimesheet.shiftCode || "";
    oTimesheet.readerNoIn = oTimesheet.readerNoIn || "";
    oTimesheet.oTimeIn = oTimesheet.oTimeIn || "";
    oTimesheet.oTimeOut = oTimesheet.oTimeOut || "";
    oTimesheet.normalHrs = oTimesheet.normalHrs || 0;
    oTimesheet.ot1 = oTimesheet.ot1 || 0;
    oTimesheet.ot1_5 = oTimesheet.ot1_5 || 0;
    oTimesheet.ot2 = oTimesheet.ot2 || 0;
    oTimesheet.ot3 = oTimesheet.ot3 || 0;
    oTimesheet.ot4 = oTimesheet.ot4 || 0;
    oTimesheet.ot1_0_calc = oTimesheet.ot1_0_calc || 0;
    oTimesheet.ot1_5_calc = oTimesheet.ot1_5_calc || 0;
    oTimesheet.ot2_0_calc = oTimesheet.ot2_0_calc || 0;
    oTimesheet.ot3_0_calc = oTimesheet.ot3_0_calc || 0;
    oTimesheet.ot4_0_calc = oTimesheet.ot4_0_calc || 0;
    oTimesheet.otHoursNoOt = oTimesheet.otHoursNoOt || 0;
    oTimesheet.leave = oTimesheet.leave || "";
    oTimesheet.workThrough = oTimesheet.workThrough || "";
    oTimesheet.publicHoliday = oTimesheet.publicHoliday || "";
    oTimesheet.approvedByEmpNo = oTimesheet.approvedByEmpNo || "";
    oTimesheet.approvedByEmpName = oTimesheet.approvedByEmpName || "";
    oTimesheet.approvedDate = oTimesheet.approvedDate || "";
    oTimesheet.approvedTime = oTimesheet.approvedTime || "";

    // Set timesheet in model immediately
    oModel.setProperty("/selectedTimesheet", oTimesheet);

    const aExcludedValues = [
        "",
        "SG PA & MC Break - Mon-Fri (Work Day)",
        "SG PA & MC Break - Sat(Off)/Sun(Rest)/PH",
        "SG PA & MC BREAK - MON-FRI (WORK DAY)"
    ];

    if (
        oTimesheet.workThrough &&
        !aExcludedValues.includes(oTimesheet.workThrough.trim())
    ) {
        oModel.setProperty("/showWorkThroughBreak", true);
    } else {
        oModel.setProperty("/showWorkThroughBreak", false);
    }

    // Calculate total available hours
    var total = Number(oTimesheet.normalHrs) +
        Number(oTimesheet.ot1) +
        Number(oTimesheet.ot1_5) +
        Number(oTimesheet.ot2) +
        Number(oTimesheet.ot3) +
        Number(oTimesheet.ot4) +
        Number(oTimesheet.otHoursNoOt);

    total = Number(total);

    oModel.setProperty("/availableHours", total);
    oModel.setProperty("/remainingHours", total);
    oModel.setProperty("/allocatedHours", 0);
    oModel.setProperty("/allocationStatus", total > 0 ? "Not Allocated" : "");
},

// Part 2: Loads existing jobsheets from backend using already-set timesheet data
_loadExistingJobsheetsFromSession: async function () {
    var oModel = this.getView().getModel();
    var oTimesheet = oModel.getProperty("/selectedTimesheet") || {};

    if (!oTimesheet.employeeNo || !oTimesheet.clockDate) {
        console.warn("No employee/date info, skipping jobsheet load");
        return;
    }

    var sODataDateTime = this._convertDDMMYYYYToODataDateTime(oTimesheet.clockDate);
    await this._loadExistingJobsheets(
        oTimesheet,
       PROXY_BASE + `${API.JOBSHEET_DATA}?$filter=emp_no eq '${oTimesheet.employeeNo}' and ts_date eq ${sODataDateTime} and status_js ne 'INVALID'`
    );
},

        _convertDDMMYYYYToODataDateTime: function (dateStr) {
            if (!dateStr) return "";

            // Expected format: DD-MM-YYYY
            const parts = dateStr.split("-");
            if (parts.length !== 3) return "";

            const dd = parts[0].padStart(2, "0");
            const mm = parts[1].padStart(2, "0");
            const yyyy = parts[2];

            // OData V2 datetime literal
            return "datetime'" + yyyy + "-" + mm + "-" + dd + "T00:00:00'";
        },

        /**
        * Handle Work Order input change for RSC role
        */
        onWorkOrderInputChange: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext();
            var oItem = oCtx.getObject();
            var oModel = this.getView().getModel();

            if (oItem.isReadOnly) {
                MessageBox.warning("This jobsheet is " + oItem.statusLabel + " and cannot be modified.\nOnly Draft or Returned jobsheets can be edited.", {
                    title: "Read-Only Status"
                });
                oModel.refresh(true);
                return;
            }

            if (oItem.isEditable === false) {
                MessageBox.warning("Cannot modify " + oItem.status + " jobsheet.");
                oModel.refresh(true);
                return;
            }

            var sValue = oEvent.getParameter("value");
            oItem.workOrderNo = sValue;

            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            oModel.refresh(true);

        },

        /************************************************************
         * Load Shift Master Data
         ************************************************************/
        _loadShiftMasterData: async function () {

            var oModel = this.getView().getModel();
            var oTimesheet = oModel.getProperty("/selectedTimesheet") || {};

            const day = oTimesheet.day || "";
            const shiftCode = oTimesheet.shiftCode || "";

            if (!day || !shiftCode) {
                console.warn(" Day or Shift Code not available in timesheet");
                oModel.setProperty("/shiftData", null);
                this._setDefaultTimeFromWithoutShift();
                return;
            }

            try {
                const shiftData = await ShiftMasterValidator.fetchShiftMasterData(day, shiftCode);

                if (shiftData) {
                    oModel.setProperty("/shiftData", shiftData);
                    this._setDefaultTimeFromWithShift(shiftData);
                } else {
                    console.warn(" No Shift Master data found, using fallback");
                    oModel.setProperty("/shiftData", null);
                    this._setDefaultTimeFromWithoutShift();
                }
            } catch (err) {
                console.error(" Error loading Shift Master:", err);
                oModel.setProperty("/shiftData", null);
                this._setDefaultTimeFromWithoutShift();
            }
        },

       _setDefaultTimeFromWithShift: function (shiftData) {
    var oModel = this.getView().getModel();
    // Only set time defaults, never create rows here
    // Row creation is handled exclusively by _ensureDefaultJobsheet()
    oModel.setProperty("/defaultTimeFrom", shiftData.norStartTime);
    oModel.setProperty("/minTimeFrom", shiftData.norStartTime);
},

       _setDefaultTimeFromWithoutShift: function () {
    var oModel = this.getView().getModel();
    // Only set time defaults, never create rows here
    // Row creation is handled exclusively by _ensureDefaultJobsheet()
    oModel.setProperty("/defaultTimeFrom", "07:00:00");
    oModel.setProperty("/minTimeFrom", "07:00:00");
},

        /************************************************************
         * Cascading Dropdown: Project → WBS → Network → Activity
         ************************************************************/
        _loadWBSByProject: function (pspid) {
            var oModel = this.getView().getModel();
            var userRole = oModel.getProperty("/userRole");
            var authArray = "";
            try {
                var auth = window.sessionStorage.getItem("timesheetData");
                if (auth) {
                    authArray = JSON.parse(auth).companyCode || "";
                }
            } catch (e) {
                console.error(" Error parsing Auth from session:", e);
            }

            if (userRole === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
                try {
                    var josbheetCode = window.sessionStorage.getItem("SubconJobsheetCompanyCode");
                    if (josbheetCode) {
                        authArray = josbheetCode || "";
                    }
                } catch (e) {
                    console.error(" Error parsing josbheetCode from session:", e);
                }
            }
            const that = this;
            const url = PROXY_BASE +
                API.WBS + "?$filter=pspid eq '" + pspid +
                "' and werks eq '" + authArray + "' &$top=" + this._dropdownConfig.maxItems +
                "&$orderby=posid asc";


            return fetch(url, {
                headers: {
                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    "Accept": "application/json"
                }
            })
                .then(r => r.json())
                .then(d => {
                    const list = (d?.d?.results || []).map(i => ({
                        key: i.posid,
                        text: i.posid + " - " + (i.post1_wbs || ""),
                        post1_wbs: i.post1_wbs || ""
                    }));


                    const oModel = that.getView().getModel();
                    oModel.setProperty("/wbsNumbers", list);
                    oModel.refresh(true);

                    return list;
                })
                .catch(err => {
                    console.error(" WBS load error:", err);
                    MessageToast.show("Failed to load WBS Numbers");
                    return [];
                });
        },

        _loadNetworkByWBS: function (wbsNo, posid_wbs) {
            const that = this;

            if (!posid_wbs) {
                const wbsList = this.getView().getModel().getProperty("/wbsNumbers") || [];
                const foundWBS = wbsList.find(w => w.key === wbsNo);
                posid_wbs = foundWBS ? foundWBS.posid_wbs : wbsNo;
            }

            const url = PROXY_BASE +
                API.NETWORK_BY_WBS + "?$filter=posid eq '" + posid_wbs +
                "'&$top=" + this._dropdownConfig.maxItems +
                "&$orderby=aufnr asc";


            return fetch(url, {
                headers: {
                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    "Accept": "application/json"
                }
            })
                .then(r => r.json())
                .then(d => {
                    const list = (d?.d?.results || []).map(i => ({
                        key: i.aufnr,
                        text: i.aufnr + " - " + (i.ktext || ""),
                        aufnr: i.aufnr || ""
                    }));


                    const oModel = that.getView().getModel();
                    oModel.setProperty("/networkNumbers", list);
                    oModel.refresh(true);

                    return list;
                })
                .catch(err => {
                    console.error(" Network load error:", err);
                    MessageToast.show("Failed to load Network Numbers");
                    return [];
                });
        },

        _loadActivityByNetwork: function (aufnr) {
            const that = this;
            const url = PROXY_BASE +
                API.ACTIVITY_BY_NETWORK + "?$filter=aufnr eq '" + aufnr +
                "'&$top=" + this._dropdownConfig.maxItems +
                "&$orderby=vornr asc";


            return fetch(url, {
                headers: {
                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    "Accept": "application/json"
                }
            })
                .then(r => r.json())
                .then(d => {
                    const list = (d?.d?.results || []).map(i => ({
                        key: i.vornr,
                        text: i.vornr + " - " + (i.ltxa1 || "")
                    }));

                    const oModel = that.getView().getModel();
                    oModel.setProperty("/activityNumbers", list);
                    oModel.refresh(true);

                    return list;
                })
                .catch(err => {
                    console.error(" Activity load error:", err);
                    MessageToast.show("Failed to load Activities");
                    return [];
                });
        },

        /************************************************************
         * Event Handlers: Project → WBS → Network → Activity
         ************************************************************/
        onProjectChange: async function (oEvent) {
            const oRow = oEvent.getSource().getBindingContext().getObject();
            const oModel = this.getView().getModel();

            if (!oRow || !oRow.project) {
                return;
            }
            // Reset dependent fields
            oRow.wbsNo = "";
            oRow.networkNo = "";
            oRow.activityNo = "";

            // Ensure rowDropdowns exists
            oRow.rowDropdowns = {
                wbs: [],
                network: [],
                activity: []
            };

            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);

            //   LOAD WBS FOR THIS ROW (handles IMHR automatically)
            await this._loadWBSForRow(oRow);

            //   NEW: Log if IMHR project selected
            if (oRow.project === "IMHR") {
            }

            oModel.refresh(true);
        },

        onWBSChange: async function (oEvent) {
            const oRow = oEvent.getSource().getBindingContext().getObject();
            const oModel = this.getView().getModel();

            if (!oRow || !oRow.wbsNo) {
                return;
            }

            oRow.networkNo = "";
            oRow.activityNo = "";
            oRow.rowDropdowns.network = [];
            oRow.rowDropdowns.activity = [];

            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);

            //   LOAD NETWORK FOR THIS ROW
            await this._loadNetworkForRow(oRow);

            oModel.refresh(true);
        },

        onNetworkChange: async function (oEvent) {
            const oRow = oEvent.getSource().getBindingContext().getObject();
            const oModel = this.getView().getModel();

            if (!oRow || !oRow.networkNo) {
                return;
            }

            oRow.activityNo = "";
            oRow.rowDropdowns.activity = [];

            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);

            //   LOAD ACTIVITY FOR THIS ROW
            await this._loadActivityForRow(oRow);

            oModel.refresh(true);
        },

        onWorkOrderInputChange: function (oEvent) {
    var oCtx = oEvent.getSource().getBindingContext();
    var oItem = oCtx.getObject();
    var oModel = this.getView().getModel();

    var aWorkOrders = oModel.getProperty("/workOrderNumbers") || [];
    var sTyped = oEvent.getParameter("value") || "";

    // Check if typed value exactly matches a valid key
    var oMatch = aWorkOrders.find(function (wo) {
        return wo.key === sTyped.trim();
    });

    if (!oMatch) {
        // Clear the field and the model value
        oEvent.getSource().setValue("");
        oItem.workOrderNo = "";
        oModel.refresh(true);
        MessageToast.show("Please select a Work Order using the search button.");
        return;
    }

    // Valid match — allow it
    oItem.workOrderNo = oMatch.key;
    oModel.setProperty("/isSaved", false);
    oModel.setProperty("/submitEnabled", false);
    oModel.refresh(true);
},



_loadWorkOrder: function () {
    var oModel = this.getView().getModel();
    var userRole = oModel.getProperty("/userRole");
    var that = this;

    var authArray = "";
    try {
        var auth = window.sessionStorage.getItem("timesheetData");
        if (auth) {
            authArray = JSON.parse(auth).companyCode || "";
        }
    } catch (e) {
        console.error("Error parsing Auth from session:", e);
    }

    if (userRole === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
        try {
            var josbheetCode = window.sessionStorage.getItem("SubconJobsheetCompanyCode");
            if (josbheetCode) {
                authArray = josbheetCode || "";
            }
        } catch (e) {
            console.error("Error parsing josbheetCode from session:", e);
        }
    }

    var filterString = "";
    if (authArray && authArray.length > 0) {
        filterString = "$filter=bukrs eq '" + authArray + "'&";
    }

    var apiUrl = PROXY_BASE +
        API.WORK_ORDER + "?" +
        filterString +
        "$orderby=aufnr asc";

    // ✅ Returns a Promise now
    return fetch(apiUrl, {
        method: "GET",
        headers: {
            "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
            "Accept": "application/json"
        }
    })
    .then(function (res) {
        if (!res.ok) throw new Error("Work Order API HTTP " + res.status);
        return res.json();
    })
    .then(function (data) {
        var aResults = (data && data.d && data.d.results) || [];

        var aWorkOrders = aResults.map(function (item) {
            return {
                key: item.aufnr || "",
                text: (item.aufnr || "") + " - " + (item.ktext || "")
            };
        });

        console.log("Total work orders loaded:", aWorkOrders.length);
        oModel.setSizeLimit(Math.max(aWorkOrders.length + 100, 10000));
        oModel.setProperty("/workOrderNumbers", aWorkOrders);
        oModel.refresh(true);
    })
    .catch(function (err) {
        console.error("Work Order load error:", err);
        MessageToast.show("Failed to load Work Order list: " + err.message);
    });
},
onWorkOrderValueHelp: function (oEvent) {
    var oView = this.getView();
    var oModel = this.getView().getModel();
    var that = this;

    // Capture context directly from the source binding context — more reliable
    var oSource = oEvent.getSource();
    var oCtx = oSource.getBindingContext();

    // Store both the path and the context at the moment of click
    this._oWorkOrderRowCtx = oCtx;
    this._oWorkOrderRowPath = oCtx ? oCtx.getPath() : null;

    console.log("Work Order Help opened for path:", this._oWorkOrderRowPath);

    if (!this._oWorkOrderDialog) {
        this._oWorkOrderDialog = new sap.m.SelectDialog({
            title: "Select Work Order",
            rememberSelections: false,
            search: function (oSearchEvent) {
                var sValue = oSearchEvent.getParameter("value");
                var oFilter = new sap.ui.model.Filter({
                    filters: [
                        new sap.ui.model.Filter("key", sap.ui.model.FilterOperator.Contains, sValue),
                        new sap.ui.model.Filter("text", sap.ui.model.FilterOperator.Contains, sValue)
                    ],
                    and: false
                });
                oSearchEvent.getParameter("itemsBinding").filter([oFilter]);
            },
            confirm: function (oConfirmEvent) {
                var oSelectedItem = oConfirmEvent.getParameter("selectedItem");
                if (!oSelectedItem) return;

                var sSelectedKey = oSelectedItem.getTitle();
                var sPath = that._oWorkOrderRowPath;

                console.log("Confirming work order:", sSelectedKey, "at path:", sPath);

                if (!sPath) {
                    console.error("No row path captured — cannot update work order");
                    MessageToast.show("Error: Could not identify row. Please try again.");
                    return;
                }

                // Always use setProperty with the captured path
                oModel.setProperty(sPath + "/workOrderNo", sSelectedKey);
                oModel.setProperty("/isSaved", false);
                oModel.setProperty("/submitEnabled", false);
                oModel.refresh(true);

                console.log("Work order updated to:", oModel.getProperty(sPath + "/workOrderNo"));
            },
            cancel: function () {
                that._oWorkOrderDialog.close();
            }
        });

        oView.addDependent(this._oWorkOrderDialog);
    }

    // Re-bind items every time dialog opens to ensure fresh binding
    this._oWorkOrderDialog.bindAggregation("items", {
        path: "/workOrderNumbers",
        template: new sap.m.StandardListItem({
            title: "{key}",
            description: "{text}"
        })
    });

    // Load work orders if not yet loaded
    var aExisting = oModel.getProperty("/workOrderNumbers") || [];
    if (aExisting.length === 0) {
        oModel.setProperty("/isLoading", true);
        this._loadWorkOrder().then(function () {
            oModel.setProperty("/isLoading", false);
        });
    }

    this._oWorkOrderDialog.open();
},

        _loadProjects: function () {
            var oModel = this.getView().getModel();
            var userRole = oModel.getProperty("/userRole");
            var that = this;

            var authArray = "";
            try {
                var auth = window.sessionStorage.getItem("timesheetData");
                if (auth) {
                    authArray = JSON.parse(auth).companyCode || "";
                }
            } catch (e) {
                console.error(" Error parsing Auth from session:", e);
            }


            if (userRole === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
                try {
                    var josbheetCode = window.sessionStorage.getItem("SubconJobsheetCompanyCode");
                    if (josbheetCode) {
                        authArray = josbheetCode || "";
                    }
                } catch (e) {
                    console.error(" Error parsing josbheetCode from session:", e);
                }
            }

            var filterString = "";
            if (authArray && authArray.length > 0) {
                filterString = "$filter=BUKRS eq '" + authArray + "'&";
            }

            var apiUrl = PROXY_BASE +
                API.PROJECT + "?" +
                filterString +
                "$top=" + this._dropdownConfig.maxItems +
                "&$orderby=pspid asc";

            fetch(apiUrl, {
                method: "GET",
                headers: {
                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    "Accept": "application/json"
                }
            })
                .then(function (res) {
                    if (!res.ok) {
                        throw new Error("Project API HTTP " + res.status);
                    }
                    return res.json();
                })
                .then(function (data) {
                    var aResults = (data && data.d && data.d.results) || [];

                    var aProjects = aResults.map(function (item) {
                        return {
                            key: item.pspid || "",
                            text: (item.pspid || "") + " - " + (item.post1 || "")
                        };
                    });

                    that.getView().getModel().setProperty("/project", aProjects);

                })
                .catch(function (err) {
                    console.error(" Project load error:", err);
                    MessageToast.show("Failed to load Project list");
                });
        },

        _loadCompanies: function () {
            var dummy = [
                { key: "1000", text: "1000 - KUOK Company" },
                { key: "2000", text: "2000 - Demo Company" }
            ];
            var oModel = this.getView().getModel();
            dummy.sort((a, b) => a.key.localeCompare(b.key));
            oModel.setProperty("/companyList", dummy);

            if (!oModel.getProperty("/selectedCompany") && dummy.length > 0) {
                oModel.setProperty("/selectedCompany", dummy[0].key);
            }
        },

        _loadDepartments: function () {
            var dummy = [
                { key: "DPT-IT", text: "DPT-IT - IT Department" },
                { key: "DPT-HR", text: "DPT-HR - HR Department" }
            ];
            var oModel = this.getView().getModel();
            dummy.sort((a, b) => a.key.localeCompare(b.key));
            oModel.setProperty("/departmentList", dummy);

            if (!oModel.getProperty("/selectedDepartment") && dummy.length > 0) {
                oModel.setProperty("/selectedDepartment", dummy[0].key);
            }
        },

        /************************************************************
         * Navigation
         ************************************************************/
        onNavBack: function () {

            try {
                window.sessionStorage.removeItem("timesheetData");
            } catch (e) {
                console.error("Error clearing session:", e);
            }

            history.back();
        },

        /************************************************************
         * Add / Delete Jobsheet Rows
         ************************************************************/
        onAddJobsheet: function () {
            var oModel = this.getView().getModel();
            var aList = oModel.getProperty("/tempJobsheets") || [];

            //   NEW: Check if any jobsheet has "Reversal Approve" status
            // If YES → Block adding new jobsheets
            // If NO (only "Reversed") → Allow adding new jobsheets
            var hasReversalApprove = aList.some(function (js) {
                var status = (js.status || "").toLowerCase();
                return status === "reversal approve" || status === "revapprove";
            });

            if (hasReversalApprove) {
                MessageBox.error(
                    " Cannot add new jobsheets while a 'Reversal Approve' jobsheet is pending.\n\n" +
                    "Please wait for the reversal approval to be completed before adding new jobsheets.",
                    { title: "Reversal Approval Pending" }
                );
                return;
            }


            if (aList.length > 0) {
                var lastRow = aList[aList.length - 1];

                if (lastRow.isEditable !== false) {
                    if (!lastRow.timeFrom || !lastRow.timeTo) {
                        MessageBox.warning("Please complete Time From and Time To for the current jobsheet before adding a new one.");
                        return;
                    }

                    if (lastRow.projectType === 0) {
                        if (lastRow.project !== "IMHR") {
                            if (!lastRow.project || !lastRow.wbsNo || !lastRow.networkNo || !lastRow.activityNo) {
                                MessageBox.warning("Please complete all Project fields for the current jobsheet before adding a new one.");
                                return;
                            }
                        } else {
                            if (!lastRow.project || !lastRow.wbsNo) {
                                MessageBox.warning("Please complete Project and WBS fields for the current jobsheet before adding a new one.");
                                return;
                            }
                        }
                    } else if (lastRow.projectType === 1) {
                        if (!lastRow.workOrderNo) {
                            MessageBox.warning("Please select a Work Order for the current jobsheet before adding a new one.");
                            return;
                        }
                    }

                    if (lastRow.duration <= 0) {
                        MessageBox.warning("Duration must be greater than 0 for the current jobsheet before adding a new one.");
                        return;
                    }
                }
            }

            var oTimesheet = oModel.getProperty("/selectedTimesheet") || {};
            var shiftData = oModel.getProperty("/shiftData");
            var newTimeFrom = JobsheetTimeValidator.getDefaultTimeFrom(aList, oTimesheet, shiftData);

            if (!newTimeFrom) {
                MessageBox.error("Unable to determine default Time From. Please check shift configuration.");
                return;
            }

            aList.push({
                jobsheetNo: aList.length + 1,
                uniqueJobsheetNo: "",
                timeFrom: newTimeFrom,
                timeTo: "",
                duration: 0,
                projectType: 0,
                project: "",
                wbsNo: "",
                networkNo: "",
                activityNo: "",
                workOrderNo: "",
                workflowInstanceId: "",
                taskInstanceId: "",
                status: "",
                isEditable: true,
                ponumber: "",
                workThroughBreak: ""
            });

            oModel.setProperty("/tempJobsheets", aList);
            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            this._recalculateSummary();

        },

        onDeleteJobsheetItem: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext();
            var j = oCtx.getObject();

            if (j.isReadOnly) {
                MessageBox.warning("Cannot delete a " + j.statusLabel + " jobsheet.\n\nOnly Draft or Returned jobsheets can be deleted.", {
                    title: "Cannot Delete - Read-Only Status"
                });
                return;
            }

            if (j.isEditable === false) {
                MessageBox.warning("Cannot delete a " + j.status + " jobsheet. Only Draft or Returned jobsheets can be deleted.");
                return;
            }

            var that = this;
            var oModel = this.getView().getModel();
            var aList = oModel.getProperty("/tempJobsheets");

            var deleteIndex = aList.findIndex(function (item) {
                return item.jobsheetNo === j.jobsheetNo;
            });

            if (deleteIndex === -1) {
                MessageToast.show("Jobsheet not found");
                return;
            }

            var previousTimeTo = null;
            if (deleteIndex > 0) {
                previousTimeTo = aList[deleteIndex - 1].timeTo;
            }

            aList = aList.filter(function (item) {
                return item.jobsheetNo !== j.jobsheetNo;
            });

            aList.forEach(function (item, idx) {
                item.jobsheetNo = idx + 1;
            });

            if (deleteIndex < aList.length) {
                var nextJobsheet = aList[deleteIndex];

                if (nextJobsheet.isEditable !== false) {
                    var shiftData = oModel.getProperty("/shiftData");

                    if (previousTimeTo) {
                        nextJobsheet.timeFrom = previousTimeTo;
                    } else if (shiftData) {
                        nextJobsheet.timeFrom = shiftData.norStartTime;
                    }
                }
            }

            oModel.setProperty("/tempJobsheets", aList);
            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);

            if (aList.length > 0) {
                var lastRecord = aList[aList.length - 1];
                oModel.setProperty("/lastRecordTimeTo", lastRecord.timeTo);
            } else {
                oModel.setProperty("/lastRecordTimeTo", "");
            }

            this._recalculateSummary();
            oModel.refresh(true);

            MessageToast.show("Jobsheet Removed");
        },

        onProjectTypeSelect: function (oEvent) {
            const oRow = oEvent.getSource().getBindingContext().getObject();
            const oModel = this.getView().getModel();

            if (oRow.isReadOnly || oRow.isEditable === false) return;

            if (oRow.projectType === 0) {
                //   Project selected → remove work order
                oRow.workOrderNo = "";
            } else {
                //   Work Order selected → remove project fields
                oRow.project = "";
                oRow.wbsNo = "";
                oRow.networkNo = "";
                oRow.activityNo = "";
                oRow.rowDropdowns = {
                    wbs: [],
                    network: [],
                    activity: []
                };
            }

            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            oModel.refresh(true);
        },

        /************************************************************
         * Time Change Handler - ONLY USES CALCULATE HOURS API
         ************************************************************/
        onJobsheetTimeChange: async function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext();
            var oItem = oCtx.getObject();
            var oModel = this.getView().getModel();
            var shiftData = oModel.getProperty("/shiftData");
            var timesheetData = oModel.getProperty("/selectedTimesheet");
            var aList = oModel.getProperty("/tempJobsheets") || [];

            // 🔒 Read-only protection
            if (oItem.isReadOnly || oItem.isEditable === false) {
                MessageBox.warning("This jobsheet cannot be modified.");
                oModel.refresh(true);
                return;
            }

            // Identify field
            var fieldId = oEvent.getSource().getId();
            var isTimeFromField = fieldId.includes("tpTimeFrom");
            var isTimeToField = fieldId.includes("tpTimeTo");
            var fieldChanged = isTimeFromField ? "timeFrom" : (isTimeToField ? "timeTo" : "");

            // 🧠 STEP 1: Time validations
            if (fieldChanged) {
                var validation = JobsheetTimeValidator.validateJobsheetTiming(
                    oItem,
                    fieldChanged,
                    aList,
                    timesheetData,
                    shiftData
                );

                if (!validation.valid) {
                    MessageBox.error(
                        validation.message +
                        (validation.suggestion ? "\n\n💡 " + validation.suggestion : ""),
                        { title: " Validation Error" }
                    );

                    if (isTimeFromField) oItem.timeFrom = "";
                    if (isTimeToField) oItem.timeTo = "";

                    oModel.refresh(true);
                    return;
                }
            }

            // 🧠 STEP 2: Call API ONLY when Time To is set
            if (isTimeToField && oItem.timeFrom && oItem.timeTo) {
                await this._callCalculateHoursAPI(oItem);
            }

            // 🧠 STEP 3: Recalculate summary
            this._recalculateSummary();

            // 🧠 STEP 4: HARD BUSINESS RULE (TOTAL vs AVAILABLE)
            var available = Number(oModel.getProperty("/availableHours")) || 0;
            var totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;

            if (totalUsed > available) {
                MessageBox.error(
                    " Total allocated hours (" + totalUsed.toFixed(2) +
                    ") exceed available hours (" + available.toFixed(2) + ").\n\n" +
                    "Please adjust the Time To value.",
                    { title: "Over Allocation Not Allowed" }
                );

                // 🔁 Revert change
                oItem.timeTo = "";
                oItem.duration = 0;

                this._recalculateSummary();
                oModel.refresh(true);
                return;
            }

            // 🧠 STEP 5: Normal flow
            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            oModel.refresh(true);

        },

        calculateDurationHours: function (timeFrom, timeTo) {
            if (!timeFrom || !timeTo) return 0;

            const fromSec = this.timeToSeconds(timeFrom);
            const toSec = this.timeToSeconds(timeTo);

            if (toSec <= fromSec) return 0;

            const durationSec = toSec - fromSec;
            return Number((durationSec / 3600).toFixed(2));
        },
        timeToSeconds: function (timeStr) {
            if (!timeStr) return 0;

            const parts = String(timeStr).split(":");
            const hours = parseInt(parts[0], 10) || 0;
            const minutes = parseInt(parts[1], 10) || 0;
            const seconds = parseInt(parts[2], 10) || 0;

            return hours * 3600 + minutes * 60 + seconds;
        },

        onWorkThroughBreakChange: async function (oEvent) {
            var oSource = oEvent.getSource();
            var oCtx = oSource.getBindingContext();
            var oItem = oCtx.getObject();
            var oModel = this.getView().getModel();

            // 🔒 Read-only protection
            if (oItem.isReadOnly || oItem.isEditable === false) {
                MessageBox.warning("This jobsheet cannot be modified.");
                oModel.refresh(true);
                return;
            }

            // Get the selected key from the event parameter
            var sValue = oEvent.getParameter("selectedKey") || oEvent.getParameter("value");

            // If value is empty, try to get it from the source
            if (!sValue) {
                sValue = oSource.getSelectedKey();
            }

            // Update the item's workThroughBreak field
            oItem.workThroughBreak = sValue;


            //   IMPORTANT: Update the model immediately to persist the value
            var aList = oModel.getProperty("/tempJobsheets") || [];
            var index = aList.findIndex(js => js.jobsheetNo === oItem.jobsheetNo);

            if (index >= 0) {
                oModel.setProperty("/tempJobsheets/" + index + "/workThroughBreak", sValue);
            }

            //   Call Calculate Hours API if both timeFrom and timeTo are available
            if (oItem.timeFrom && oItem.timeTo) {

                // Show busy indicator
                oModel.setProperty("/isLoading", true);
                oModel.refresh(true);

                try {
                    await this._callCalculateHoursAPI(oItem);

                    // Update the model with new duration
                    if (index >= 0) {
                        oModel.setProperty("/tempJobsheets/" + index + "/duration", oItem.duration);
                    }

                    // Recalculate summary
                    this._recalculateSummary();

                    // 🧠 HARD BUSINESS RULE: Check if total exceeds available
                    var available = Number(oModel.getProperty("/availableHours")) || 0;
                    var totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;

                    if (totalUsed > available) {
                        MessageBox.warning(
                            " Total allocated hours (" + totalUsed.toFixed(2) +
                            ") now exceed available hours (" + available.toFixed(2) + ").\n\n" +
                            "Please adjust the time or break selection.",
                            { title: "Over Allocation Warning" }
                        );
                    }

                    // MessageToast.show("Hours recalculated with break: " + oItem.duration.toFixed(2) + " hrs");

                } catch (err) {
                    console.error(" Error recalculating hours:", err);
                    // MessageToast.show("Failed to recalculate hours. Please try again.");
                } finally {
                    oModel.setProperty("/isLoading", false);
                }
            } else {
                MessageToast.show("Please set Time From and Time To first");
            }

            // Reset save/submit flags
            oModel.setProperty("/isSaved", false);
            oModel.setProperty("/submitEnabled", false);
            oModel.refresh(true);

        },

        /************************************************************
         *   CALCULATE HOURS API - ONLY WAY TO GET DURATION
         ************************************************************/
        _callCalculateHoursAPI: async function (jobsheet) {
            var oModel = this.getView().getModel();
            var timesheetData = oModel.getProperty("/selectedTimesheet");

            if (!timesheetData || !timesheetData.employeeNo || !timesheetData.clockDate) {
                console.warn(" Missing timesheet data for Calculate Hours API");
                return;
            }

            // Convert time from HH:MM:SS to HHMMSS format
            var startTime = this._convertTimeToHHMMSS(jobsheet.timeFrom);
            var endTime = this._convertTimeToHHMMSS(jobsheet.timeTo);

            // Convert clock date to SAP OData format
            var tsDate = this._convertToSAPODataDate(timesheetData.clockDate);

            var payload = {
                Empno: timesheetData.employeeNo,
                Tsdate: tsDate,
                StartTime: startTime,
                EndTime: endTime,
                WorkThBreak: jobsheet.workThroughBreak || ""
            };


            try {
                var response = await fetch(
                    PROXY_BASE + API.HOUR_CAL,
                    {
                        method: "POST",
                        headers: {
                            "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                            "Content-Type": "application/json",
                            "Accept": "application/json"
                        },
                        body: JSON.stringify(payload)
                    }
                );

                if (!response.ok) {
                    throw new Error("Calculate Hours API failed: " + response.status);
                }

                var data = await response.json();

                //   CRITICAL: Use ConsumedHrs from API as duration
                if (data) {
                    var consumedHrs = 0;

                    // Handle different response formats
                    if (data.d && data.d.ConsumedHrs !== undefined) {
                        consumedHrs = parseFloat(data.d.ConsumedHrs || "0");
                    } else if (data.ConsumedHrs !== undefined) {
                        consumedHrs = parseFloat(data.ConsumedHrs || "0");
                    }

                    //   Update jobsheet duration with API-calculated value
                    jobsheet.duration = consumedHrs;

                    // Update summary if available from API
                    if (data.TotalAvlHrs) {
                        oModel.setProperty("/availableHours", parseFloat(data.TotalAvlHrs || "0"));
                    }
                    if (data.TotalUsedHrs) {
                        oModel.setProperty("/totalHoursUsed", parseFloat(data.TotalUsedHrs || "0"));
                    }
                    if (data.TotalRemHrs) {
                        oModel.setProperty("/remainingHours", parseFloat(data.TotalRemHrs || "0"));
                    }

                    this._updateAllocationStatus();
                    oModel.refresh(true);

                }

            } catch (err) {
                console.error(" Calculate Hours API Error:", err);
                MessageToast.show("Failed to calculate hours. Please try again.");
            }
        },

        /************************************************************
         * Summary Calculation
         ************************************************************/
        _recalculateSummary: function () {
            var oModel = this.getView().getModel();
            var aList = oModel.getProperty("/tempJobsheets") || [];
            var available = Number(oModel.getProperty("/availableHours")) || 0;


            var totalUsed = 0;
            var editableAllocated = 0;

            //   NEW: Track reversed jobsheets to exclude their durations
            var reversedPairs = this._findReversedPairs(aList);

            for (var i = 0; i < aList.length; i++) {
                var item = aList[i];
                var duration = Number(item.duration) || 0;

                //   NEW: Skip if this jobsheet is part of a reversed pair
                if (reversedPairs.includes(item.uniqueJobsheetNo)) {
                    continue;
                }

                totalUsed += duration;

                if (item.isEditable !== false) {
                    editableAllocated += duration;
                }
            }

            totalUsed = Number(totalUsed.toFixed(2));
            editableAllocated = Number(editableAllocated.toFixed(2));

            var remaining = available - totalUsed;
            remaining = Number(remaining.toFixed(2));

            oModel.setProperty("/totalHoursUsed", totalUsed);
            oModel.setProperty("/allocatedHours", editableAllocated);
            oModel.setProperty("/remainingHours", remaining);

            this._updateAllocationStatus();

            // 🚫 HARD BUSINESS RULE: Cannot exceed available hours
            if (totalUsed > available) {
                console.warn(" Over-allocation detected:", totalUsed, ">", available);

                oModel.setProperty("/submitEnabled", false);
                oModel.setProperty("/isSaved", false);
                oModel.setProperty("/overAllocated", true);
            } else {
                oModel.setProperty("/overAllocated", false);
            }
        },

        /**
        * Find reversed jobsheet pairs (Reversal Approve/Reversed status)
        * Returns array of jobsheet numbers that should be excluded from total
        */
        _findReversedPairs: function (jobsheets) {
            var reversedJobsheetNos = [];

            // Step 1: Find all Reversal Approve and Reversed entries
            var reversalEntries = jobsheets.filter(function (js) {
                var status = (js.status || "").toLowerCase();
                return status === "reversal approve" ||
                    status === "reversed" ||
                    status === "revapprove";
            });


            // Step 2: For each reversal entry, find matching pair with same time
            for (var i = 0; i < reversalEntries.length; i++) {
                var reversal = reversalEntries[i];

                // Add the reversal entry itself
                if (reversal.uniqueJobsheetNo) {
                    reversedJobsheetNos.push(reversal.uniqueJobsheetNo);
                }

                // Find matching entry with same timeFrom and timeTo
                var matchingEntry = jobsheets.find(function (js) {
                    return js.uniqueJobsheetNo !== reversal.uniqueJobsheetNo &&
                        js.timeFrom === reversal.timeFrom &&
                        js.timeTo === reversal.timeTo;
                });

                if (matchingEntry) {
                    if (matchingEntry.uniqueJobsheetNo) {
                        reversedJobsheetNos.push(matchingEntry.uniqueJobsheetNo);
                    }
                }
            }

            // Remove duplicates
            reversedJobsheetNos = reversedJobsheetNos.filter(function (value, index, self) {
                return self.indexOf(value) === index;
            });


            return reversedJobsheetNos;
        },

        _updateAllocationStatus: function () {
            var oModel = this.getView().getModel();
            var available = Number(oModel.getProperty("/availableHours")) || 0;
            var totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;
            var remaining = Number(oModel.getProperty("/remainingHours")) || 0;

            var status = "";

            if (!available && !totalUsed) {
                status = "";
            } else if (totalUsed === 0) {
                status = "Not Allocated";
            } else if (Math.abs(remaining) < 0.01) {
                status = "Fully Allocated";
            } else if (remaining < 0) {
                status = "Over-Allocated";
            } else {
                status = "Partially Allocated";
            }

            oModel.setProperty("/allocationStatus", status);

        },

        /************************************************************
         * Save & Submit
         ************************************************************/
        onSaveJobsheets: async function () {
            var oModel = this.getView().getModel();

            let sData = window.sessionStorage.getItem("timesheetData");

            let oTimesheet = {};
            try {
                oTimesheet = JSON.parse(sData) || {};
            } catch (err) {
                return;
            }


            var available = Number(oModel.getProperty("/availableHours")) || 0;
            var totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;

            if (totalUsed > available) {
                MessageBox.error(
                    " Total allocated hours (" + totalUsed.toFixed(2) +
                    ") exceed available hours (" + available.toFixed(2) + ").\n\n" +
                    "Please adjust jobsheet times before saving.",
                    { title: "Over Allocation Not Allowed" }
                );
                return;
            }

            if (sessionStorage.getItem("UserRole") !== "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
                const sSkillCode = oTimesheet?.skillSetCode?.trim() || "";
                if (!sSkillCode) {
                    MessageBox.error("Skillset code is required for the employee you are submitting. Please contact HR to update the skill code.", {
                        title: "Validation Error"
                    });
                    return;
                }
            }

            try {

                this._setAllControlsEnabled(false);
                oModel.setProperty("/isLoading", true);
                oModel.refresh(true);

                await SaveSubmitHandler.saveJobsheets(this);

            } catch (err) {
                console.error(" Save error:", err);
                MessageBox.error("Error saving jobsheets. Please try again.");
            } finally {
                oModel.setProperty("/isLoading", false);
                this._setAllControlsEnabled(true);
                oModel.refresh(true);
            }
        },

        onSubmitJobsheets: async function () {
            var oModel = this.getView().getModel();
            var oModel = this.getView().getModel();

            var available = Number(oModel.getProperty("/availableHours")) || 0;
            var totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;

            if (totalUsed > available) {
                MessageBox.error(
                    " Cannot submit jobsheets.\n\n" +
                    "Total allocated hours (" + totalUsed.toFixed(2) +
                    ") exceed available hours (" + available.toFixed(2) + ").",
                    { title: "Over Allocation Not Allowed" }
                );
                return;
            }

            try {

                this._setAllControlsEnabled(false);
                oModel.setProperty("/isLoading", true);
                oModel.refresh(true);

                await SaveSubmitHandler.submitJobsheets(this);

            } catch (err) {
                console.error(" Submit error:", err);
                MessageBox.error("Error submitting jobsheets. Please try again.");
            } finally {
                oModel.setProperty("/isLoading", false);
                this._setAllControlsEnabled(true);
                oModel.refresh(true);
            }
        },

        _setAllControlsEnabled: function (bEnabled) {
            var oView = this.getView();

            var btnSave = oView.byId("btnSave");
            var btnSubmit = oView.byId("btnSubmit");
            var btnCancel = oView.byId("btnCancel");
            var navBtn = oView.byId("navBackBtn");

            if (btnSave) btnSave.setEnabled(bEnabled);
            if (btnSubmit) btnSubmit.setEnabled(bEnabled && this.getView().getModel().getProperty("/submitEnabled"));
            if (btnCancel) btnCancel.setEnabled(bEnabled);
            if (navBtn) navBtn.setEnabled(bEnabled);

        },

        onCancelJobsheets: function () {
            MessageBox.confirm("Cancel and discard changes?", {
                onClose: function (act) {
                    if (act === "OK") {
                        history.back();
                    }
                }
            });
        },

        /************************************************************
         * Helper Functions
         ************************************************************/
        _convertTimeToHHMMSS: function (timeStr) {
            if (!timeStr) return "";
            return timeStr.replace(/:/g, "");
        },

        _convertToSAPODataDate: function (dateStr) {
            if (!dateStr) return "";

            let year, month, day;

            if (typeof dateStr === "string") {
                if (dateStr.includes("/")) {
                    const parts = dateStr.split("/");
                    day = parts[0];
                    month = parts[1];
                    year = parts[2];
                } else if (dateStr.includes("-")) {
                    const parts = dateStr.split("-");
                    if (parts[0].length === 4) {
                        year = parts[0];
                        month = parts[1];
                        day = parts[2];
                    } else {
                        day = parts[0];
                        month = parts[1];
                        year = parts[2];
                    }
                }
            } else if (dateStr instanceof Date) {
                year = dateStr.getUTCFullYear();
                month = dateStr.getUTCMonth() + 1;
                day = dateStr.getUTCDate();
            }

            const d = new Date(Date.UTC(
                parseInt(year, 10),
                parseInt(month, 10) - 1,
                parseInt(day, 10),
                0, 0, 0, 0
            ));

            return "/Date(" + d.getTime() + ")/";
        },

        /************************************************************
         * Formatters
         ************************************************************/
        formatAllocationState: function (s) {
            if (s === "Fully Allocated") return "Success";
            if (s === "Partially Allocated") return "Information";
            if (s === "Over-Allocated") return "Error";
            if (s === "Not Allocated") return "None";
            return "None";
        },

        formatRemainingState: function (s) {
            var n = Number(s);
            if (isNaN(n)) return "None";
            if (n < 0) return "Error";
            if (Math.abs(n) < 0.01) return "Success";
            return "Information";
        },

        formatAllocationStatusState: function (s) {
            if (s === "Fully Allocated") return "Success";
            if (s === "Partially Allocated") return "Information";
            if (s === "Over-Allocated") return "Error";
            if (s === "Not Allocated") return "None";
            return "None";
        },

        formatProjectFieldsVisible: function (i) {
            return i === 0;
        },

        formatWorkOrderFieldsVisible: function (i) {
            return i === 1;
        },

        formatDisplayValue: function (s) {
            if (s === null || s === undefined || s === "") return "-";
            return s;
        },

        formatStatusState: function (s) {
            if (s === "Pending") return "Information";
            if (s === "Reversal Approve") return "Information";
            if (s === "Approved") return "Success";
            if (s === "Reversed") return "Success";
            if (s === "Rejected") return "Error";
            if (s === "Returned") return "Information";
            if (s === "Draft") return "Information";
            return "None";
        },

        formatIsEditable: function (status) {
            if (!status || status === "" || status === "Draft" || status === "Returned") {
                return true;
            }
            return false;
        },

        getStatusBadgeState: function (status) {
            if (status === "Approved") return "Success";
            if (status === "Pending") return "Warning";
            if (status === "Returned") return "Information";
            if (status === "REVAPPROVE" || status === "Reversal Approve") return "Error";
            if (status === "Reversed") return "Error";
            if (status === "Draft" || status === "") return "None";
            return "None";
        },

        formatStatusLabel: function (status) {
            if (!status || status === "") return "Draft";
            if (status === "REVAPPROVE") return "Reversal Approve";
            if (status.toLowerCase() === "reversed") return "Reversed";
            return status.charAt(0).toUpperCase() + status.slice(1);
        },

        isRowReadOnly: function (status) {
            return status === "Approved" || status === "Pending";
        },

        getMinTimeFrom: function () {
            var oModel = this.getView().getModel();
            return oModel.getProperty("/minTimeFrom") || "07:30:00";
        },

        formatDurationDisplay: function (duration, status) {
            if (duration === null || duration === undefined || duration === "") {
                return "0.00";
            }

            const nDuration = Number(duration).toFixed(2);

            if (!status) {
                return nDuration;
            }

            const s = status.toLowerCase();

            //   Prefix minus for reversed entries
            if (
                s === "reversed" ||
                s === "reversal approve" ||
                s === "revapprove"
            ) {
                return "-" + nDuration;
            }

            return nDuration;
        }


    });
});