"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.listGoDaddyDomains = void 0;
const axios_1 = __importDefault(require("axios"));
const listGoDaddyDomains = async (req, res) => {
    const { accessKey, secret } = req.body;
    try {
        console.log("godaddy Credentials:", accessKey, secret);
        const godaddyHeaders = {
            Authorization: `sso-key ${accessKey}:${secret}`,
            "Content-Type": "application/json",
            Accept: "application/json",
        };
        const response = await axios_1.default.get("https://api.godaddy.com/v1/domains", {
            headers: godaddyHeaders,
        });
        // console.log("response from GoDaddy:", response.data);
        res.status(200).json(response.data);
    }
    catch (error) {
        res.status(500).json({ error: "Failed to fetch domains from GoDaddy" });
    }
};
exports.listGoDaddyDomains = listGoDaddyDomains;
