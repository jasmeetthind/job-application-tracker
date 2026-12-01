import { describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";

const API_URL = "http://127.0.0.1:3001";

describe("JobTrack account security", () => {
  it("prevents users from accessing other accounts", async () => {
    // Create two independent browser-like sessions
    const userA = request.agent(API_URL);
    const userB = request.agent(API_URL);

    // Generate unique fictional email addresses
    const testId = randomUUID();
    const password = "DemoTestPassword_12345!";

    // Register User A
    const registerA = await userA
      .post("/api/auth/register")
      .send({
        email: `security-a-${testId}@example.com`,
        password,
      });

    expect(registerA.status).toBe(201);

    // Register User B
    const registerB = await userB
      .post("/api/auth/register")
      .send({
        email: `security-b-${testId}@example.com`,
        password,
      });

    expect(registerB.status).toBe(201);

    // User A creates an application
    const created = await userA
      .post("/api/applications")
      .send({
        company: "ExampleCo",
        position: "Demo Developer",
        status: "Applied",
      });

    expect(created.status).toBe(201);

    const applicationId = created.body.id;

    // User A can see their application
    const applicationsA = await userA.get(
      "/api/applications"
    );

    expect(applicationsA.status).toBe(200);

    expect(
      applicationsA.body.some(
        (app) => app.id === applicationId
      )
    ).toBe(true);

    // User B cannot see User A's application
    const applicationsB = await userB.get(
      "/api/applications"
    );

    expect(applicationsB.status).toBe(200);

    expect(
      applicationsB.body.some(
        (app) => app.id === applicationId
      )
    ).toBe(false);

    // User B cannot modify User A's application
    const updateAttempt = await userB
      .patch(`/api/applications/${applicationId}`)
      .send({ status: "Offer" });

    expect(updateAttempt.status).toBe(404);

    // User B cannot delete User A's application
    const deleteAttempt = await userB.delete(
      `/api/applications/${applicationId}`
    );

    expect(deleteAttempt.status).toBe(404);

    // Confirm User A's application was not changed
    const checkOwner = await userA.get(
      "/api/applications"
    );

    const originalApplication = checkOwner.body.find(
      (app) => app.id === applicationId
    );

    expect(originalApplication.status).toBe("Applied");

    // The owner can delete their own application
    const ownerDelete = await userA.delete(
      `/api/applications/${applicationId}`
    );

    expect(ownerDelete.status).toBe(204);

    // After logout, User A loses access
    const logout = await userA.post("/api/auth/logout");

    expect(logout.status).toBe(204);

    const afterLogout = await userA.get(
      "/api/applications"
    );

    expect(afterLogout.status).toBe(401);
  }, 20000);
});