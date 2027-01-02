// The kitchen table with a pretend Supabase, for trying things on your own computer: node test/dev.js
const http = require("http"), express = require("express");
const { Server } = require("colyseus");
const { setUp } = require("./fakes");
const profiles = {};
for (const n of ["Max", "Mia", "Leo", "Ana", "Sam"]) profiles[n] = { username: n, bankroll: 12450 };
const { KitchenRoom } = setUp(profiles);
const app = express();
app.get("/bank", (req, res) => res.json(profiles));
// Cut someone's connection the way a sleeping phone does: http://localhost:2567/drop/Max
app.get("/drop/:name", (req, res) => {
    for (const room of rooms) for (const c of room.clients) if (c.userData.userId === req.params.name) c.ref.terminate();
    res.end();
});
const rooms = new Set();
const server = new Server({ server: http.createServer(app), greet: false });
server.define("kitchen", KitchenRoom).on("create", (room) => rooms.add(room)).on("dispose", (room) => rooms.delete(room));
server.listen(Number(process.env.PORT || 2567)).then(() => console.log("kitchen on " + (process.env.PORT || 2567)));
