import type { FastifyInstance } from "fastify";
import { z } from "zod";
import bcrypt from "bcrypt";
import { prisma } from "@nc/db";

const sessionSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function authRoutes(app: FastifyInstance) {
  /** Create session (JWT) — REST: collection of sessions */
  app.post("/sessions", async (req, reply) => {
    const parsed = sessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
    }
    const { email, password } = parsed.data;

    const emp = await prisma.employee.findUnique({
      where: { email },
      include: { department: true, workArea: { select: { code: true } } },
    });
    if (!emp || !emp.active) {
      return reply.code(401).send({ error: "invalid_credentials" });
    }
    const ok = await bcrypt.compare(password, emp.passwordHash);
    if (!ok) return reply.code(401).send({ error: "invalid_credentials" });

    const token = app.jwt.sign(
      {
        sub: emp.id,
        role: emp.role,
        deptId: emp.deptId,
        companyId: emp.companyId,
        workAreaId: emp.workAreaId,
        workAreaCode: emp.workArea?.code ?? null,
      },
      { expiresIn: "1h" },
    );

    return {
      token,
      user: {
        id: emp.id,
        email: emp.email,
        name: emp.name,
        role: emp.role,
        deptId: emp.deptId,
        deptName: emp.department.name,
        lang: emp.lang,
        workAreaId: emp.workAreaId,
        workAreaCode: emp.workArea?.code ?? null,
      },
    };
  });

  /** Current authenticated user */
  app.get("/me", { preHandler: [app.authenticate] }, async (req) => {
    const payload = req.user as { sub: string };
    const emp = await prisma.employee.findUnique({
      where: { id: payload.sub },
      include: { department: true, workArea: { select: { code: true } } },
    });
    if (!emp) throw app.httpErrors.unauthorized();
    return {
      id: emp.id,
      email: emp.email,
      name: emp.name,
      role: emp.role,
      deptId: emp.deptId,
      deptName: emp.department.name,
      lang: emp.lang,
      workAreaId: emp.workAreaId,
      workAreaCode: emp.workArea?.code ?? null,
    };
  });

  /** Current user's safety reports (history) */
  app.get("/me/reports", { preHandler: [app.authenticate] }, async (req) => {
    const user = req.user as { sub: string };
    const rows = await prisma.report.findMany({
      where: { empId: user.sub },
      orderBy: { reportedAt: "desc" },
      include: { event: { select: { id: true, title: true, type: true } } },
      take: 50,
    });
    return rows;
  });
}
