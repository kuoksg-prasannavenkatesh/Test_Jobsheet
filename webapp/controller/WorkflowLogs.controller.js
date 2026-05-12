sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, MessageToast, API) {
    "use strict";

    const TOKEN_URL = API.TOKEN_URL;
    const WF_BASE  = API.WF_BASE;

    const CLIENT_ID = API.CLIENT_ID;
    const CLIENT_SECRET = API.CLIENT_SECRET;

    return Controller.extend("kuokjobsheet.controller.WorkflowLogs", {

        /* =========================================================== */ 
        /* Lifecycle                                                   */
        /* =========================================================== */

        onInit() {
            this.getView().setModel(new JSONModel({
                jobsheetNumber: "",
                workflowLogs: []
            }));

            this.getOwnerComponent()
                .getRouter()
                .getRoute("WorkflowLogs")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        async _onRouteMatched(oEvent) {
            const instanceId = oEvent.getParameter("arguments").instanceId;
            const status = oEvent.getParameter("arguments").status || "";

            await this._loadContext(instanceId, status);
        },

        /* =========================================================== */
        /* Load Workflow Context                                      */
        /* =========================================================== */

        async _loadContext(instanceId, status) {
            try {
                const token = await this._getAccessToken();

                const res = await fetch(
                    `${WF_BASE}/workflow-instances/${instanceId}/context`,
                    {
                        headers: {
                            Authorization: "Bearer " + token,
                            Accept: "application/json"
                        }
                    }
                );

                if (!res.ok) {
                    throw new Error("Failed to load workflow context");
                }

                const ctx = await res.json();
                const data = this._normalizeContext(ctx, status);

                const oModel = this.getView().getModel();
                oModel.setProperty("/jobsheetNumber", data.jobsheetNumber);
                oModel.setProperty("/workflowLogs", data.workflowLogs);

            } catch (e) {
                console.error(e);
                MessageToast.show("Unable to load workflow logs");
            }
        },

        /* =========================================================== */
        /* Normalize Context + Logs                                   */
        /* =========================================================== */

        _normalizeContext(ctx, status) {
            let src = {};

             if (status === "Pending" || status === "Reversal Approve") {
                src = ctx.form_jobsheet_1
            } else if (status === "Approved" || status === "Reversal Approve") {
                src = ctx.form_approvalOfJobsheet_2
            } else if (status === "Returned" || status === "Reversed" || status.toLowerCase() === "draft") {
                src = ctx.form_approvalOfJobsheet_2
            } else {
                src = ctx.startEvent?.jobsheetinputs
            }

            return {
                jobsheetNumber: src.jobsheetNumber || src.JobSheetID || "",
                workflowLogs: this._normalizeWorkflowLogs(src.workflowLogs || [])
            };
        },

        /* =========================================================== */
        /* Normalize Workflow Logs (KEY FIX)                           */
        /* =========================================================== */

        _normalizeWorkflowLogs(logs) {
            return logs.map(log => ({
                role     : "",
                email    : log.email || log.Email || "",
                comment  : log.comment || "",
                userID   : log.email || log.Email || log.role || log.Role || "",
                status   : log.status || log.status_1 || log.status_2 || "Pending",
                log_date : log.date_1 || log.date || ""
            }));
        },

        /* =========================================================== */
        /* Formatters                                                 */
        /* =========================================================== */

        formatDate(value) {
            if (!value) return "";

            const d = new Date(value);
            if (isNaN(d.getTime())) return "";

            return (
                d.getDate().toString().padStart(2, "0") + "-" +
                (d.getMonth() + 1).toString().padStart(2, "0") + "-" +
                d.getFullYear() + " " +
                d.getHours().toString().padStart(2, "0") + ":" +
                d.getMinutes().toString().padStart(2, "0")
            );
        },

        /* =========================================================== */
        /* OAuth                                                      */
        /* =========================================================== */ 

        async _getAccessToken() {
            const body = new URLSearchParams({ grant_type: "client_credentials" });

            const res = await fetch(TOKEN_URL, {
                method: "POST",
                headers: {
                    Authorization: "Basic " + btoa(CLIENT_ID + ":" + CLIENT_SECRET),
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body
            });

            const data = await res.json();
            return data.access_token;
        }, 

        onNavBack() {
            history.back(); 
        }
    });
}); 