sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, MessageToast, MessageBox, API) {
    "use strict";

    const TOKEN_URL = API.TOKEN_URL;
    const WF_BASE =API.WF_BASE;

    const CLIENT_ID =API.CLIENT_ID;

    const CLIENT_SECRET =API.CLIENT_SECRET;

    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS = API.PASSWORD
    const PROXY_BASE = API.BASE_URL;

    return Controller.extend("kuokjobsheet.controller.JobsheetPage", {

        onInit: function () {
            this.getView().setModel(new JSONModel({
                viewData: {},
                timesheetData: {},
                status: ""
            }));

            // Extract email and role from URL
            this._extractUrlParams();

            this.oRouter = this.getOwnerComponent().getRouter();
            this.oRouter.getRoute("JobsheetPage")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        /* =========================================================== */
        /* Extract Email and Role from URL                            */
        /* =========================================================== */
        _extractUrlParams: function () {
            try {
                const sFullURL = window.location.href;
                const sHash = window.location.hash;
                const sSearch = window.location.search;

                let sEmail = null;
                let sRole = null;

                // Try to get params from query string in hash (after #)
                if (sHash && sHash.includes('?')) {
                    const sHashQuery = sHash.split('?')[1];
                    const oHashParams = new URLSearchParams(sHashQuery);
                    sEmail = oHashParams.get('email');
                    sRole = oHashParams.get('role');
                }

                // If not found, try regular query string
                if (!sEmail && sSearch) {
                    const oSearchParams = new URLSearchParams(sSearch);
                    sEmail = oSearchParams.get('email');
                    sRole = oSearchParams.get('role');
                }

                // Decode and store
                this._userEmail = sEmail ? decodeURIComponent(sEmail) : null;
                this._userRole = sRole ? decodeURIComponent(sRole) : null;

            } catch (err) {
                console.error("Error extracting URL params:", err);
                this._userEmail = null;
                this._userRole = null;
            }
        },

        _onRouteMatched: async function (oEvent) {
            const args = oEvent.getParameter("arguments");
            this.workflowInstanceId = args.instanceId;
            const status = args.status;

            this.getView().getModel().setProperty("/status", status);
            await this._loadContext(this.workflowInstanceId, status);
        },

        _loadContext: async function (instanceId, status) {
            try {
                const token = await this._getAccessToken();

                const res = await fetch(
                    `${WF_BASE}/workflow-instances/${instanceId}/context`,
                    {
                        method: "GET",
                        headers: {
                            "Authorization": "Bearer " + token,
                            "Accept": "application/json"
                        }
                    }
                );

                if (!res.ok) {
                    throw new Error("Failed to load workflow context");
                }

                const ctx = await res.json();

                //  STRICT: UI DATA COMES ONLY FROM form_jobsheet_1
                if (!ctx.form_jobsheet_1) {
                    throw new Error("form_jobsheet_1 not found in workflow context");
                }

                // clone to avoid mutating workflow object
                const uiData = Object.assign({}, ctx.form_jobsheet_1);

                // OPTIONAL: normalize / format if needed
                // uiData.date = this._formatODataDate(uiData.date);

                // bind ONLY this to UI
                const oModel = this.getView().getModel();
                oModel.setProperty("/viewData", uiData);
                oModel.setProperty("/hasData", true);

                //  Load timesheet data based on employee number
                if (uiData.employeeNumber) {
                    await this._loadTimesheetData(uiData.employeeNumber);
                }

            } catch (err) {
                console.error(err);
                sap.m.MessageToast.show("Unable to load jobsheet details");
            }
        },

        /* =========================================================== */
        /* LOAD TIMESHEET DATA FROM API                                */
        /* =========================================================== */

        _loadTimesheetData: async function (employeeNumber) {
            try {
                const url = `${PROXY_BASE}${API.TIMESHEET}?$filter=emp_no eq '${employeeNumber}'`;

                const res = await fetch(url, {
                    method: "GET",
                    headers: {
                        "Authorization": this._authHeader(),
                        "Accept": "application/json"
                    }
                });

                if (!res.ok) {
                    throw new Error("Timesheet API HTTP " + res.status);
                }

                const data = await res.json();
                const results = data?.d?.results || [];

                if (results.length > 0) {
                    const timesheetData = results[0];

                    // Format the timesheet data
                    const formattedData = {
                        employeeNo: timesheetData.emp_no || "",
                        employeeCardNum: timesheetData.emp_cardnum || "",
                        employeeCoCode: timesheetData.emp_cocode || "",
                        skillSetCode: timesheetData.skill_set_code || "",
                        departmentCode: timesheetData.dept_code || "",
                        ccCode: timesheetData.cc_code || "",
                        otGrpCode: timesheetData.ot_grp_code || "",
                        clockDate: this._formatODataDate(timesheetData.clock_date),
                        day: timesheetData.day_js || "",
                        shiftCode: timesheetData.shift_code || "",
                        readerNoIn: timesheetData.reader_no_in || "",
                        timeIn: timesheetData.time_in || "",
                        timeOut: timesheetData.time_out || "",
                        normalHrs: parseFloat(timesheetData.normal_hrs) || 0,
                        ot1: parseFloat(timesheetData.ot1_0) || 0,
                        ot1_5: parseFloat(timesheetData.ot1_5) || 0,
                        ot2: parseFloat(timesheetData.ot2_0) || 0,
                        ot3: parseFloat(timesheetData.ot3_0) || 0,
                        ot4: parseFloat(timesheetData.ot4_0) || 0,
                        otHrsNonOt: parseFloat(timesheetData.ot_hrs_non_ot) || 0,
                        workThrough: timesheetData.work_through || "",
                        leave: timesheetData.leave_js || "",
                        publicHoliday: timesheetData.ph || "",
                        approvedBy: timesheetData.ts_approved_by || "",
                        approvedDate: timesheetData.ts_approved_date || "",
                        approvedTime: timesheetData.ts_approved_time || "",
                        status: timesheetData.status_js || ""
                    };

                    this.getView().getModel().setProperty("/timesheetData", formattedData);
                } else {
                    console.warn("No timesheet data found for employee:", employeeNumber);
                }

            } catch (err) {
                console.error("Timesheet load error:", err);
                MessageToast.show("Failed to load timesheet data");
            }
        },

        /* =========================================================== */
        /* AUTH HEADER                                                */
        /* =========================================================== */

        _authHeader: function () {
            return "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS);
        },

        _getRemarks: function () {
            return this.byId("taRemarks").getValue().trim();
        },


        /* ================= APPROVE ================= */

        onApprovePress: async function () {

    this.getView().setBusy(true);   // show loading overlay

    try {

        const sRemarks = this._getRemarks();
        const data = this.getView().getModel().getProperty("/viewData");
        const payload = this._buildApprovePayload(data, sRemarks);

        await this._completeTask(payload);   // wait until HTTP 200

        this.getView().setBusy(false);

        MessageToast.show("Approved successfully");

        // wait 2 seconds so backend updates reflect
        setTimeout(() => {

            history.back();

            setTimeout(() => {
                sap.ui.getCore().getEventBus().publish("ApproverDashboard", "Refresh");
            }, 400);

        }, 1500);

    } catch (e) {

        this.getView().setBusy(false);
        MessageBox.error("Approve failed");

    }
},

        /* ================= REJECT ================= */

        onRejectPress: async function () {

    const remark = this._getRemarks();

    if (!remark) {
        MessageBox.error("Remarks are mandatory for return.", {
            onClose: () => this.byId("taRemarks").focus()
        });
        return;
    }

    this.getView().setBusy(true);   // loading screen

    try {

        const data = this.getView().getModel().getProperty("/viewData");
        const payload = this._buildRejectPayload(data, remark);

        await this._completeTask(payload);

        this.getView().setBusy(false);

        MessageToast.show("Returned successfully");

        setTimeout(() => {

            history.back();

            setTimeout(() => {
                sap.ui.getCore().getEventBus().publish("ApproverDashboard", "Refresh");
            }, 400);

        }, 1500);

    } catch (e) {

        this.getView().setBusy(false);
        MessageBox.error("Returned failed");

    }
},

        /* ================= PAYLOAD BUILDERS ================= */

        _buildApprovePayload: function (d, sRemarks) {
            let workflowLogs = [];
            d.workflowLogs.forEach((ele) => {
                workflowLogs.push({
                    email: ele.email || "",
                    comment: ele.comment || "",
                    date_1: ele.date_1 || "",
                    status_2: ele.status_1 || ""
                })
            })
            return {
                status: "COMPLETED",
                decision: "submit",
                context: {
                    employeeNumber: d.employeeNumber,
                    employeeName: d.employeeName,
                    date: d.date,
                    day: d.day,
                    departmentCode: d.departmentCode,
                    departmentName: d.departmentName,
                    companyCode: d.companyCode,
                    ph: d.publicHoliday || "",
                    publicHoliday: d.publicHoliday || "",
                    jobsheetNumber: d.jobsheetID || d.jobsheetNumber,
                    timeFrom: d.timeFrom,
                    timeTo: d.timeTo,
                    duration: String(d.duration),
                    assignmentType: d.assignmentType,
                    projectNo: d.projectNo || "",
                    wBSNo: d.wBSNo || "",
                    networkNo: d.networkNo || "",
                    activityNo: d.activityNo || "",
                    workOrder: d.workOrderNo || "",
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedBy: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedTime: new Date().toTimeString().split(' ')[0],
                    sAPStatus: "",
                    timesheetDate: d.tsDate,
                    jobsheetApproveRequest: "1",
                    approvedDate: this._getODataNow(),
                    status_1: d.status === "REVAPPROVE" ? "Reversed" : "Approved",
                    workflowLogs: [
                        ...workflowLogs,
                        {
                            email: this._userEmail || sessionStorage.getItem("email") || "",
                            comment: sRemarks,
                            date_1: new Date().toISOString().split('T')[0],
                            status_2: d.status === "REVAPPROVE" ? "Reversed" : "Approved"
                        }
                    ]
                }
            };
        },

        _buildRejectPayload: function (d, remark) {

            let workflowLogs = [];
            d.workflowLogs.forEach((ele) => {
                workflowLogs.push({
                    email: ele.email || "",
                    comment: ele.comment || "",
                    date_1: ele.date_1 || "",
                    status_2: ele.status_1 || ""
                })
            })

            return {
                status: "COMPLETED",
                decision: "submit",
                context: {
                    employeeNumber: d.employeeNumber,
                    employeeName: d.employeeName,
                    date: d.date,
                    day: d.day,
                    departmentCode: d.departmentCode,
                    departmentName: d.departmentName,
                    companyCode: d.companyCode,
                    ph: d.publicHoliday || "",
                    publicHoliday: d.publicHoliday || "",
                    jobsheetNumber: d.jobsheetID || d.jobsheetNumber,
                    timeFrom: d.timeFrom,
                    timeTo: d.timeTo,
                    duration: String(d.duration),
                    assignmentType: d.assignmentType,
                    projectNo: d.projectNo || "",
                    wBSNo: d.wBSNo || "",
                    networkNo: d.networkNo || "",
                    activityNo: d.activityNo || "",
                    workOrder: d.workOrderNo || "",
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedBy: this._userEmail || sessionStorage.getItem("email") || "",
                    approvedTime: new Date().toTimeString().split(' ')[0],
                    sAPStatus: "",
                    timesheetDate: d.tsDate,
                    jobsheetApproveRequest: "2",
                    approvedDate: this._getODataNow(),
                    status_1: "Returned",
                    workflowLogs: [
                        ...workflowLogs,
                        {
                            email: this._userEmail || sessionStorage.getItem("email") || "",
                            comment: remark,
                            date_1: new Date().toISOString().split('T')[0],
                            status_2: "Returned"
                        }
                    ]
                }
            };
        },

        /* ================= WORKFLOW ================= */

        _completeTask: async function (payload) {
            this.getView().setBusy(true);
            try {
                const token = await this._getAccessToken();
                const list = await fetch(
                    `${WF_BASE}/task-instances?workflowInstanceId=${this.workflowInstanceId}`,
                    { headers: { Authorization: "Bearer " + token } }
                ).then(r => r.json());

                const taskId = list[list.length - 1].id;

                await fetch(
                    `${WF_BASE}/task-instances/${taskId}`,
                    {
                        method: "PATCH",
                        headers: {
                            Authorization: "Bearer " + token,
                            "Content-Type": "application/json"
                        },
                        body: JSON.stringify(payload)
                    }
                );
            } finally {
                this.getView().setBusy(false);
            }
        },

        /* ================= HELPERS ================= */

        _getAccessToken: async function () {
            const res = await fetch(TOKEN_URL, {
                method: "POST",
                headers: {
                    Authorization: "Basic " + btoa(CLIENT_ID + ":" + CLIENT_SECRET),
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: "grant_type=client_credentials"
            });
            return (await res.json()).access_token;
        },

        _toODataDate: function (display) {
            const [dd, mm, yyyy] = display.split("-");
            return "/Date(" + new Date(yyyy, mm - 1, dd).getTime() + ")/";
        },

        _getODataNow: function () {
            return "/Date(" + Date.now() + ")/";
        },

        _formatODataDate: function (odata) {
            if (!odata) return "";
            const ms = parseInt(String(odata).replace(/\D/g, ""), 10);
            if (isNaN(ms)) return "";
            const d = new Date(ms);
            return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
        },




        formatODataDate: function (sODataDate) {
            if (!sODataDate) {
                return "";
            }

            // Extract milliseconds from /Date(1761935400000)/
            const iMillis = parseInt(sODataDate.replace(/\D/g, ""), 10);
            if (isNaN(iMillis)) {
                return "";
            }

            const oDate = new Date(iMillis);

            const dd = String(oDate.getDate()).padStart(2, "0");
            const mm = String(oDate.getMonth() + 1).padStart(2, "0");
            const yyyy = oDate.getFullYear();

            return `${dd}-${mm}-${yyyy}`;
        },

        onNavBack: function () {
            history.back();
        },

        onRefresh: function () {
            if (this.workflowInstanceId) {
                const status = this.getView().getModel().getProperty("/status");
                this._loadContext(this.workflowInstanceId, status);
            }
        },

        formatStatusState: function (sStatus) {
            if (!sStatus) {
                return "None";
            }

            const s = sStatus.toLowerCase();

            if (s === "approved" || s === "completed") {
                return "Success";
            }

            if (s === "pending") {
                return "Information";
            }

            if (s === "returned" || s === "withdrawn") {
                return "Warning";
            }

            if (s === "revapprove" || s === "reversal approve") {
                return "Warning";
            }

            if (s === "reversed") {
                return "Success";
            }

            return "None";
        },

        formatStatusText: function (sStatus) {
            if (!sStatus) {
                return "";
            }

            const s = sStatus.toString().toLowerCase();

            if (s === "revapprove") {
                return "Reversal Approve";
            }

            if (s === "reversed") {
                return "Reversed";
            }

            // Default formatting
            return sStatus.charAt(0).toUpperCase() + sStatus.slice(1).toLowerCase();
        },


    });
});


