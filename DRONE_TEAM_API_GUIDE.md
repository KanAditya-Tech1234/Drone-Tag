# Drone Tag API: guide for the drone team

Everything you need to send data from a drone or tracker to the Drone Tag server, without reading the server code.

> **Status (27 Oct 2026):** API version 1.1.0 is **live** at **`https://drone-tag-hixr.onrender.com`** (temporary Render test service). Every endpoint below was checked there with synthetic test data: 27 of 27 checks passed. **No access key is needed.** Check that the service is up any time with `GET /health`.

---

## A. Server details

| Item | Value |
|---|---|
| Base URL (temporary test hosting) | `https://drone-tag-hixr.onrender.com` |
| **Interactive API docs** | **`https://drone-tag-hixr.onrender.com/docs`** (Swagger UI: every endpoint with fields, examples and "Try it out") |
| Environment | Render free web service, **for testing only**. The final server will be a Hostinger VPS; only the base URL changes then. |
| API version | 1.1.1 (`package.json`) |
| Authentication | **None**: no key or token is needed for any request |
| Content types | `application/json`, `multipart/form-data`, raw image bytes (`image/*`), raw text config (`text/plain`, ...) |
| Size limits | Image 15 MB; configuration file 1 MB; JSON body 1 MB |
| Time format | Any text up to 40 characters; ISO 8601 UTC recommended, e.g. `2026-10-27T10:00:00Z`. The server also records its own `receivedAt` (UTC). |
| Units | Degrees (WGS84) for latitude / longitude, metres for altitude |

### Authentication

None. Devices send data, and anyone reads it, **without any key or token**. Older firmware that still sends an `X-Device-Key` header (or `?key=` in the URL) keeps working; the server simply ignores it.

### Response format

Every JSON reply has `"status": "ok"` or `"status": "error"` plus a `message` when something is wrong. Upload replies always include **`intervalMs`**: the delay chosen on the dashboard **for that Tracker ID** (each drone can have its own; drones without one get the default). Wait that long (start to start) before your next upload. Keep reading it from every reply, as the sketches already do: a change on the dashboard reaches the drone with its next reply.

---

## B. Endpoint reference

| Method | Endpoint | Purpose | Content type | Authentication |
|---|---|---|---|---|
| GET | `/health` | Is the server running? | – | none |
| POST | `/api/data` | Location, image, or location + image | JSON, multipart/form-data, or raw image | none |
| GET | `/api/data/<TrackerId>` | Read positions, image list, delay; `?photo=<id>` returns an image | – | none |
| POST | `/api/telemetry` | Battery, flight / spray status and other measurements | JSON | none |
| GET | `/api/telemetry/<TrackerId>` | Read that tracker's telemetry | – | none |
| GET | `/api/telemetry` | Latest telemetry of every tracker | – | none |
| POST | `/api/config` | Upload a configuration file | multipart/form-data or raw text | none |
| GET | `/api/config/<TrackerId>` | List configuration files; `?file=<id>` or `?file=latest` downloads one | – | none |

`TrackerId` identifies your device (e.g. `DRONE-01`). Use **1–64 letters, digits, `.`, `_` or `-`**. Upper / lower case are treated the same.

> **Important: TrackerId = drone tag number.** In the Abhyuday Bharat app, every pilot registers the drone they fly with its **UAN number** and **drone tag number**. A farmer's report shows the images filed under the drone tag number of the pilot who flew the job. So set each drone tag's `TrackerId` to exactly the drone tag number its pilot registers (case does not matter), and give every drone a different TrackerId.

---

### 1. `GET /health`

```
GET https://drone-tag-hixr.onrender.com/health
```
Success (`200`):
```json
{"status":"ok","success":true,"message":"Drone Tag API is running","startedAt":"2026-10-27T10:06:47.596Z","serverTime":"2026-10-27T10:07:06.640Z"}
```
The free Render service sleeps after 15 minutes without requests; the first request then takes 30–60 s.

---

### 2. `POST /api/data`: location and images

Three ways to send. Pick whichever your hardware supports.

**Fields** (case-insensitive aliases in brackets):

| Field | Type | Required | Notes |
|---|---|---|---|
| `TrackerId` (`trackerId`, `id`) | text | yes | defaults to `UNKNOWN` if missing; always send it |
| `Latitude` (`lat`) | number, degrees | yes for a position* | −90 … 90 |
| `Longitude` (`lon`, `lng`) | number, degrees | yes for a position* | −180 … 180 |
| `Altitude` (`alt`) | number, metres | no | stored as e.g. `"15m"` |
| `Timestamp` (`ts`, `time`) | text | no | when the reading was taken |
| `FlightId` (`flight_id`) | whole number | no | flight number, **any whole number** (no range limit); `"12"` as text also works |
| `BatteryHealth` (`battery_health`) | whole number | no | **any whole number** (no range limit) |
| `BatteryStatus` (`battery_status`) | text | no | up to 40 characters, e.g. `GOOD`, `LOW`, `CHARGING`, `CRITICAL` |
| `FlightAcres` (`flight_acres`) | number | no | acres covered in this flight, **decimals allowed** (e.g. `2.5`); shown in the GPS tables |
| `SessionAcres` (`session_acres`) | number | no | acres covered in this session, decimals allowed; shown in the GPS tables |
| `TotalAcres` (`total_acres`) | number | no | total acres of the drone, decimals allowed; shown in the **Total acres** tile above the flight map |
| `image` | file | no | any image format except SVG, max 15 MB |

\* An image without coordinates is still stored (it just cannot be placed on the map). A request with neither an image nor valid coordinates is refused. `0,0` counts as "no GPS fix".

**A) Position only (JSON)**
```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/data" \
  -H "Content-Type: application/json" \
  -d '{"TrackerId":"TEST-DRONE-01","Latitude":"23.057984","Longitude":"72.521018","Altitude":"15","Timestamp":"2026-10-27T10:00:00Z","FlightId":12,"BatteryHealth":96,"BatteryStatus":"GOOD","FlightAcres":2.5,"SessionAcres":7.25,"TotalAcres":152.75}'
```

**B) Position + image (form-data)**
```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/data" \
  -F "TrackerId=TEST-DRONE-01" -F "Latitude=23.0581" -F "Longitude=72.5212" -F "Altitude=18" \
  -F "Timestamp=2026-10-27T10:00:10Z" -F "FlightId=12" -F "BatteryHealth=95" -F "BatteryStatus=GOOD" -F "FlightAcres=2.5" -F "SessionAcres=7.25" -F "TotalAcres=152.75" -F "image=@photo.jpg"
```

**C) Image as the raw body, details in the URL** (for modems that can only send one file):
```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/data?trackerId=TEST-DRONE-01&lat=23.0583&lon=72.5214&alt=20&ts=2026-10-27T10:00:20Z&filename=photo.jpg&FlightId=12&BatteryHealth=94&BatteryStatus=GOOD&FlightAcres=2.5&SessionAcres=7.25&TotalAcres=152.75" \
  -H "Content-Type: image/jpeg" --data-binary @photo.jpg
```
URL parameters: `trackerId`, `lat`, `lon`, `alt`, `ts` (URL-encode spaces as `%20`), `filename` (optional original name), `FlightId`, `BatteryHealth`, `BatteryStatus`, `FlightAcres`, `SessionAcres`, `TotalAcres`.

Each image is a separate request. Send them one after another as they are captured; there is no video stream.

**Success (`200`)**
```json
{"status":"ok","intervalMs":10000,"photoId":"1793095626790-2"}
```
`photoId` is `null` when no image was sent.

**Errors**

| Code | Example message | Cause |
|---|---|---|
| 400 | `invalid or missing coordinates (Latitude/Longitude)` | no image and no valid position |
| 400 | `body is not an image — send JSON, form-data, or an image file with Content-Type image/...` | the body is neither JSON nor an image |
| 400 | `images are not accepted inside JSON ...` | base64 image in JSON (not supported) |
| 400 | `FlightId must be a whole number` / `BatteryHealth must be a whole number` | a decimal or a word instead of a whole number |
| 413 | `image too large (max 15 MB)` | image over 15 MB |

---

### 3. `GET /api/data/<TrackerId>`: read what the server stored

```
GET https://drone-tag-hixr.onrender.com/api/data/TEST-DRONE-01
```
Returns `latest` (newest position), `points` (trail, oldest first), `photos` (every stored image with `id`, `mime`, `size`, `receivedAt`, `url`), `photoCount`, `intervalMs`, `seq`.

- `?since=<seq>`: only points newer than that number.
- `?photo=<photoId>` or `?photo=latest`: returns **the image file itself**, exactly as uploaded.
- `GET /api/data` (no TrackerId): all trackers together.
- Unknown TrackerId → `404` with the list of known trackers.
- **Distance covered:** each flight in `sessions` has a `distance` object.
  `flownM` is the distance flown along the path, in metres: the sum of all GPS hops, ignoring jitter under 3 m and bad fixes. It also has
  `straightLineM`, `startEndBox`, `areaBox` (with `areaM2`), `durationSec` and `avgSpeedKmh`.
  Each point has `distanceFromStartM`, and a skipped bad fix has `"gpsJump": true`.
  Nothing changes for the drone: the server calculates all of this from the positions it already receives. Sending positions more often gives a more exact distance.

---

### 4. `POST /api/telemetry`: telemetry

JSON object, `Content-Type: application/json`. Field names may be `BatteryPercent`, `batteryPercent` or `battery_percent`.

| Field | Type / unit | Range | Required |
|---|---|---|---|
| `TrackerId` | text | see rules above | **yes** |
| `Timestamp` | text | ≤ 40 chars | no |
| `BatteryPercent` | number, % | 0–100 | no |
| `BatteryVoltage` | number, volts | 0–100 | no |
| `FlightStatus` | text | `IDLE`, `ARMED`, `TAKING_OFF`, `FLYING`, `HOVERING`, `RETURNING`, `LANDING`, `LANDED`, `ERROR` | no |
| `SprayStatus` | text | `OFF`, `ON`, `PAUSED`, `TANK_EMPTY`, `ERROR` | no |
| `TankLevelPercent` | number, % | 0–100 | no |
| `FlowRateLpm` | number, litres/minute | 0–1000 | no |
| `SpeedMps` | number, m/s | 0–200 | no |
| `HeadingDeg` | number, degrees (0 = north) | 0–360 | no |
| `Satellites` | whole number | 0–100 | no |
| `SignalDbm` | number, dBm | −150–0 | no |
| `Latitude`, `Longitude`, `Altitude` | numbers (degrees, metres) | as in section 2 | no; if sent, both coordinates are required, and the position is also added to the map trail |
| `Extra` | object | up to 30 fields; each a number, true/false, or text ≤ 100 chars | no; for any other measurement |

At least **one** measurement besides `TrackerId` / `Timestamp` is required. Status values are case-insensitive. Unknown fields are ignored and listed in `ignoredFields` in the reply.

```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/telemetry" \
  -H "Content-Type: application/json" \
  -d '{"TrackerId":"TEST-DRONE-01","Timestamp":"2026-10-27T10:00:30Z","BatteryPercent":76.5,"BatteryVoltage":22.4,"FlightStatus":"FLYING","SprayStatus":"ON","TankLevelPercent":64,"FlowRateLpm":1.8,"SpeedMps":5.2,"HeadingDeg":270,"Satellites":14,"SignalDbm":-71,"Latitude":23.0585,"Longitude":72.5216,"Altitude":12,"Extra":{"pumpPressureBar":2.1}}'
```

**Success (`201`)**
```json
{"status":"ok","intervalMs":10000,"telemetryId":"1793095626830-4","seq":4}
```

**Errors**: `400` with every problem listed:
```json
{"status":"error","message":"invalid telemetry","errors":["BatteryPercent must be a number between 0 and 100"]}
```
Other errors: `400 invalid JSON`, `413` body over 1 MB.

**Read it back**
```
GET https://drone-tag-hixr.onrender.com/api/telemetry/TEST-DRONE-01?limit=20
```
Returns `latest`, `records` (newest `limit` records, default 100, max 1000), `count`, `seq`. Use `?since=<seq>` for only newer records. `GET /api/telemetry` returns the latest record of every tracker. Unknown tracker → `404`.

---

### 5. `POST /api/config`: configuration files

Text configuration files only: `.json`, `.plan`, `.yaml`, `.yml`, `.xml`, `.csv`, `.txt`, `.cfg`, `.conf`, `.ini`, `.param`, `.params`, `.waypoints`. Max **1 MB**; UTF-8 text. `.json` / `.plan` files must be valid JSON.

**Form-data** (fields: `TrackerId` required, `Description` optional ≤ 200 chars, file field `file`):
```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/config" \
  -F "TrackerId=TEST-DRONE-01" -F "Description=Test mission plan" -F "file=@mission.plan"
```

**Raw body** (name in the URL):
```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/config?trackerId=TEST-DRONE-01&filename=params.txt" \
  -H "Content-Type: text/plain" --data-binary @params.txt
```

**Success (`201`)**: returned only after the file is written to disk:
```json
{"status":"ok","intervalMs":10000,"config":{"id":"1793095626908-6","trackerId":"TEST-DRONE-01","originalName":"mission.plan","description":"Test mission plan","mime":"application/json","size":63,"sha256":"407ed574…","receivedAt":"2026-10-27T10:07:06.908Z","seq":6,"url":"/api/config/TEST-DRONE-01?file=1793095626908-6"}}
```
Compare `sha256` with your own file to confirm it arrived intact.

**Errors**: `400` (`file type ".exe" not allowed ...`, `the file is not valid JSON`, `the file is not a text file`, `TrackerId is required ...`), `413 configuration file too large (max 1 MB)`, `500 the configuration file could not be stored`.

**List / download**:
```bash
curl "https://drone-tag-hixr.onrender.com/api/config/TEST-DRONE-01"
curl "https://drone-tag-hixr.onrender.com/api/config/TEST-DRONE-01?file=latest" -o latest-config
```

---

### 6. `POST /api/packet`: data packets

```
POST https://drone-tag-hixr.onrender.com/api/packet
Content-Type: application/json
```
```json
{
  "id": "1005",
  "lat": 23.078143,
  "lon": 72.531243,
  "Alt": 16.5,
  "Alt_R": "AGL",
  "d_x": 0.32,
  "d_y": -0.18,
  "d_z": 0.19,
  "FlightId": 12,
  "BatteryHealth": 96,
  "BatteryStatus": "GOOD"
}
```

| Field | Meaning | Required | Type / range |
|---|---|---|---|
| `id` | Drone / tag ID | yes | text (1-64 letters, digits, `.`, `_`, `-`) or a whole number |
| `lat` | Latitude | yes | number, -90..90 |
| `lon` | Longitude | yes | number, -180..180 |
| `Alt` | Altitude (metres) | no | number |
| `Alt_R` | Altitude reference | no | text up to 40 characters (e.g. `MSL`, `AGL`) **or** a number |
| `d_x`, `d_y`, `d_z` | Deltas | no | numbers |
| `FlightId` | Flight number | no | any whole number (no range limit); text like `"12"` is also accepted |
| `BatteryHealth` | Battery health | no | any whole number (no range limit) |
| `BatteryStatus` | Battery status | no | text up to 40 characters, e.g. `GOOD`, `LOW`, `CHARGING`, `CRITICAL` |
| `Timestamp` | Device time | no | IST `YYYY-MM-DD HH:MM:SS` (else the arrival time is used) |

- Field names ignore case, `_`, `-` and spaces (`Alt_R` = `alt_r` = `AltR`). The earlier long names still work: `long`, `Altitude`, `Altitude Reference`, `delta_x` ... Numbers may be sent as text.
- Up to **100 packets in one request** as a JSON array: all are stored, or none if any is invalid.
- Reply `201`: `{"status":"ok","intervalMs":5000,"packetId":"…","seq":12}`. Unknown fields are listed in `ignoredFields` and not stored.
- Invalid → `400` with every problem in `errors`.
- Read back: `GET /api/packet/1005` (one drone) or `GET /api/packet` (all), oldest first, `?since=<seq>`, `?limit=N`. The reply names the fields `trackerId, lat, long, altitude, altitudeReference, deltaX, deltaY, deltaZ, flightId, batteryHealth, batteryStatus`.
- Live feed: `GET /api/packet-stream` (Server-Sent Events). The dashboard page **Data packets** shows every new packet at once, without refreshing.

```bash
curl -X POST "https://drone-tag-hixr.onrender.com/api/packet" -H "Content-Type: application/json" -d "{\"id\":\"1005\",\"lat\":23.078143,\"lon\":72.531243,\"Alt\":16.5,\"Alt_R\":\"AGL\",\"d_x\":0.32,\"d_y\":-0.18,\"d_z\":0.19,\"FlightId\":12,\"BatteryHealth\":96,\"BatteryStatus\":\"GOOD\"}"
```

---

## C. Replacing the test values

All values in the examples are **synthetic test data**. For real flights:
- `TrackerId`: the ID printed on / configured in your device.
- `Latitude` / `Longitude` / `Altitude`: the GNSS fix (decimal degrees, metres). Leave them out, or send `0,0`, when there is no fix.
- `Timestamp`: the GNSS / device time of the reading.
- Telemetry: the live values from the flight controller.

On Windows Command Prompt, write JSON with escaped quotes, e.g. `-d "{\"TrackerId\":\"TEST-DRONE-01\"}"`, or use Postman.

---

## D. Testing step by step

**Postman:** import `postman/Drone-Tracker-API.postman_collection.json` and `postman/Drone-Tag-Render.postman_environment.json`, choose the environment **Drone Tag - Render test**, and set `trackerId` to your device's ID. Run the requests from top to bottom.

1. **Is the server up?** `GET /health` → `200` and `"success":true`. If it takes ~60 s the first time, the free service was waking up. If `/health` returns `404`, the new version is not deployed yet.
2. **First request:** send a position (section 2A) → `200 {"status":"ok",...}`.
3. **Check it arrived:** `GET /api/data/<your TrackerId>`. Your point is in `latest`, and images are in `photos`. The live map at the base URL shows it within a second or two.
4. **Telemetry and config:** sections 4 and 5, then read them back.
5. **Read the reply:** `200` / `201` = stored. `400` = fix the data using `message` / `errors`. `413` = file too large. `5xx` or no reply = server problem; retry after 30–60 s.

**Common failures**

| Symptom | Likely cause |
|---|---|
| No reply for ~60 s, then OK | free service was asleep |
| `400 body is not an image` | wrong `Content-Type`, or the body is empty / truncated |
| `400 invalid JSON` | quotes not escaped (Windows), trailing comma |
| Modem error 7xx / timeout | APN, signal or SSL problem on the modem; test the same request with curl from a PC |
| Data disappeared | the free Render service restarted or was redeployed (see limitations) |

**When a test fails, send us:** the exact URL and method, the headers, the body or file name and size, the HTTP status and reply text, the time (UTC), the TrackerId, and for modems the AT-command log.

---

## E. Current limitations (test environment)

| Area | Status |
|---|---|
| Position, image, telemetry, config upload | **Implemented and live** (v1.1.0); checked on the Render service with synthetic data on 27 Oct 2026 |
| Storage | Files on the service's own disk. **On Render's free plan everything (images, telemetry, configs, positions) is wiped on every restart / redeploy.** The server keeps the newest 500 images, 1,000 positions, 2,000 telemetry records and 200 configuration files. |
| Sleep | Free service sleeps after 15 min idle; first request then takes 30–60 s |
| Authentication | None: anyone with the URL can send data, read it, change the delay or clear all data from the dashboard |
| Rate limiting | None yet; please do not send faster than the `intervalMs` reply |
| HTTPS | Yes (Render). Plain HTTP is redirected. |
| Real hardware | **Not tested yet.** All tests so far used synthetic data. Hardware testing is the drone team's next step. |
