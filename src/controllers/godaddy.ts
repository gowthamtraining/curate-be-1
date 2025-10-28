// godaddy.ts
import { Request, Response } from "express";
import axios from "axios";

export const listGoDaddyDomains = async (
  req: Request,
  res: Response
): Promise<void> => {
  const { accessKey, secret } = req.body;
  try {
    console.log("godaddy Credentials:", accessKey, secret);
    const godaddyHeaders = {
      Authorization: `sso-key ${accessKey}:${secret}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    const response = await axios.get("https://api.godaddy.com/v1/domains", {
      headers: godaddyHeaders,
    });
    // console.log("response from GoDaddy:", response.data);
    res.status(200).json(response.data);
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch domains from GoDaddy" });
  }
};
