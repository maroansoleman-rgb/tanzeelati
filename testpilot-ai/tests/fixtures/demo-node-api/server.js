const express = require("express");
const config = require("./config");
const app = express();
app.use(require("cors")());
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.get("/users", (_req, res) => res.json([{ id: 1, name: "demo" }]));
app.get("/calc", (req, res) => res.send(String(eval(req.query.expr))));
app.listen(config.port);
