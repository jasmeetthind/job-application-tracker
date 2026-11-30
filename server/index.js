import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { randomUUID } from "node:crypto";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { fileURLToPath } from "node:url";

import { pool } from "./db.js";
import authRouter, { requireAuth } from "./auth.js";

// ------------------------------------
// 1. Express configuration
// ------------------------------------

const app = express();

const PORT = Number(process.env.PORT) || 3001;

const isProduction =
  process.env.NODE_ENV === "production";

const isLocalHttpPreview =
  process.env.LOCAL_HTTP_PREVIEW === "true";

app.use(express.json());

// ------------------------------------
// 2. Production security settings
// ------------------------------------

if (isProduction) {
  app.set("trust proxy", 1);

  // Enable Helmet for the real deployed website.
  // Skip it for the local HTTP production preview.
  if (!isLocalHttpPreview) {
    app.use(helmet());
  }

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,

    message: {
      error: "Too many attempts. Try again later.",
    },
  });

  app.use("/api/auth/login", authLimiter);

  app.use("/api/auth/register", authLimiter);
}

// ------------------------------------
// 3. Session configuration
// ------------------------------------

if (!process.env.SESSION_SECRET) {
  throw new Error(
    "Missing SESSION_SECRET environment variable."
  );
}

// Store login sessions in PostgreSQL
const PgSession = connectPgSimple(session);

app.use(
  session({
    name: "jobtrack.sid",

    store: new PgSession({
      pool,
      createTableIfMissing: true,
    }),

    secret: process.env.SESSION_SECRET,

    resave: false,
    saveUninitialized: false,

    cookie: {
      httpOnly: true,
      sameSite: "lax",

      // Require HTTPS in real production.
      // Allow HTTP only for local production testing.
      secure: isProduction && !isLocalHttpPreview,

      maxAge: 24 * 60 * 60 * 1000,
    },
  })
);

// ------------------------------------
// 4. Authentication routes
// ------------------------------------

app.use("/api/auth", authRouter);

// All job application endpoints require login
app.use("/api/applications", requireAuth);

// ------------------------------------
// 5. Validation
// ------------------------------------

const validStatuses = [
  "Applied",
  "Interview",
  "Offer",
  "Rejected",
];

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ------------------------------------
// 6. GET applications
// ------------------------------------

// Retrieve applications owned by the logged-in user
app.get("/api/applications", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, company, position, status
       FROM job_applications
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [req.session.userId]
    );

    res.json(result.rows);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Could not retrieve applications.",
    });
  }
});

// ------------------------------------
// 7. POST application
// ------------------------------------

// Add a new application for the logged-in user
app.post("/api/applications", async (req, res) => {
  const { company, position, status } = req.body ?? {};

  if (
    typeof company !== "string" ||
    !company.trim() ||
    company.trim().length > 100 ||
    typeof position !== "string" ||
    !position.trim() ||
    position.trim().length > 150 ||
    !validStatuses.includes(status)
  ) {
    return res.status(400).json({
      error: "Invalid application details.",
    });
  }

  try {
    const result = await pool.query(
      `INSERT INTO job_applications
       (id, company, position, status, user_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, company, position, status`,
      [
        randomUUID(),
        company.trim(),
        position.trim(),
        status,
        req.session.userId,
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Could not add application.",
    });
  }
});

// ------------------------------------
// 8. PATCH application
// ------------------------------------

// Update the status of an application owned by the user
app.patch("/api/applications/:id", async (req, res) => {
  const { id } = req.params;
  const newStatus = req.body?.status;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      error: "Invalid application ID.",
    });
  }

  if (!validStatuses.includes(newStatus)) {
    return res.status(400).json({
      error: "Invalid status.",
    });
  }

  try {
    const result = await pool.query(
      `UPDATE job_applications
       SET status = $1
       WHERE id = $2 AND user_id = $3
       RETURNING id, company, position, status`,
      [newStatus, id, req.session.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Application not found.",
      });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Could not update application.",
    });
  }
});

// ------------------------------------
// 9. DELETE application
// ------------------------------------

// Delete an application owned by the logged-in user
app.delete("/api/applications/:id", async (req, res) => {
  const { id } = req.params;

  if (!uuidPattern.test(id)) {
    return res.status(400).json({
      error: "Invalid application ID.",
    });
  }

  try {
    const result = await pool.query(
      `DELETE FROM job_applications
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [id, req.session.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        error: "Application not found.",
      });
    }

    res.status(204).send();
  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Could not delete application.",
    });
  }
});

// ------------------------------------
// 10. Serve React in production
// ------------------------------------

if (isProduction) {
  const distDirectory = fileURLToPath(
    new URL("../dist/", import.meta.url)
  );

  // Serve the production React files
  app.use(express.static(distDirectory));

  // Return JSON for unknown API endpoints
  app.use("/api", (_req, res) => {
    res.status(404).json({
      error: "API endpoint not found.",
    });
  });

  // Serve React for browser routes
  app.get("/{*path}", (_req, res) => {
    res.sendFile("index.html", {
      root: distDirectory,
    });
  });
}

// ------------------------------------
// 11. Start Express and PostgreSQL
// ------------------------------------

async function startServer() {
  try {
    // Verify the database connection
    await pool.query("SELECT 1");

    // Start Express
    app.listen(PORT, "0.0.0.0", () => {
      console.log(
        `JobTrack backend running at http://localhost:${PORT}`
      );

      console.log(
        "PostgreSQL connected successfully!"
      );
    });
  } catch (error) {
    console.error(
      "Database connection failed:",
      error
    );

    process.exit(1);
  }
}

void startServer();