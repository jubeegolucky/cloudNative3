import { PrismaClient, Role, EventType, EventSeverity } from "@prisma/client";
import bcrypt from "bcrypt";

type WorkAreaRow = { id: string; code: string; countryCode: string; defaultLang: string };

const prisma = new PrismaClient() as any;

type AreaSeedConfig = {
  code: string;
  name: string;
  countryCode: string;
  defaultLang: string;
  teams: [string, string, string];
};

const AREA_CONFIGS: AreaSeedConfig[] = [
  {
    code: "tw",
    name: "台灣",
    countryCode: "tw",
    defaultLang: "zh-TW",
    teams: ["Backend", "Frontend", "Operations"],
  },
  {
    code: "ca",
    name: "加拿大",
    countryCode: "ca",
    defaultLang: "en-US",
    teams: ["Platform", "Infrastructure", "SiteOps"],
  },
  {
    code: "cn",
    name: "中國",
    countryCode: "cn",
    defaultLang: "zh-TW",
    teams: ["Platform", "Application", "Operations"],
  },
  {
    code: "de-muc",
    name: "德國-慕尼黑",
    countryCode: "de",
    defaultLang: "en-US",
    teams: ["Platform", "Security", "SiteOps"],
  },
  {
    code: "jp-yokohama",
    name: "日本-横濱市",
    countryCode: "jp",
    defaultLang: "ja-JP",
    teams: ["Backend", "Frontend", "SRE"],
  },
  {
    code: "jp-osaka",
    name: "日本-大阪市",
    countryCode: "jp",
    defaultLang: "ja-JP",
    teams: ["Platform", "Infra", "Operations"],
  },
  {
    code: "jp-tsukuba",
    name: "日本-筑波市",
    countryCode: "jp",
    defaultLang: "ja-JP",
    teams: ["Data", "Product", "SiteOps"],
  },
  {
    code: "kr",
    name: "韓國",
    countryCode: "kr",
    defaultLang: "en-US",
    teams: ["Platform", "Quality", "Operations"],
  },
  {
    code: "nl",
    name: "荷蘭",
    countryCode: "nl",
    defaultLang: "en-US",
    teams: ["Logistics", "Infrastructure", "Support"],
  },
  {
    code: "us-az",
    name: "美國-亞利桑那州",
    countryCode: "us",
    defaultLang: "en-US",
    teams: ["Platform", "Operations", "Security"],
  },
  {
    code: "us-ca",
    name: "美國-加利福尼亞州",
    countryCode: "us",
    defaultLang: "en-US",
    teams: ["Frontend", "Backend", "SRE"],
  },
  {
    code: "us-ma",
    name: "美國-麻薩諸塞州",
    countryCode: "us",
    defaultLang: "en-US",
    teams: ["Research", "Platform", "Operations"],
  },
  {
    code: "us-tx",
    name: "美國-德克薩斯州",
    countryCode: "us",
    defaultLang: "en-US",
    teams: ["Infrastructure", "Data", "Operations"],
  },
  {
    code: "us-wa",
    name: "美國-華盛頓州",
    countryCode: "us",
    defaultLang: "en-US",
    teams: ["Cloud", "Platform", "Support"],
  },
  {
    code: "us-dc",
    name: "美國-華盛頓哥倫比亞特區",
    countryCode: "us",
    defaultLang: "en-US",
    teams: ["Compliance", "Security", "Operations"],
  },
];

const COUNTRY_PHONE: Record<string, { code: string; localLength: number }> = {
  tw: { code: "886", localLength: 9 },
  ca: { code: "1", localLength: 10 },
  cn: { code: "86", localLength: 11 },
  de: { code: "49", localLength: 10 },
  jp: { code: "81", localLength: 10 },
  kr: { code: "82", localLength: 10 },
  nl: { code: "31", localLength: 9 },
  us: { code: "1", localLength: 10 },
};

const GLOBAL_CHUNK_SIZE = 5000;

function normalizeCode(input: string): string {
  return input.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function formatPhone(countryCode: string, serial: number): string {
  const conf = COUNTRY_PHONE[countryCode] ?? { code: "1", localLength: 10 };
  const local = String(9000000000 + serial).slice(-conf.localLength);
  return `+${conf.code}${local}`;
}

async function createAreaWorkAreas() {
  return Promise.all(
    AREA_CONFIGS.map((area) =>
      prisma.workArea.create({
        data: {
          code: area.code,
          name: area.name,
          countryCode: area.countryCode,
          defaultLang: area.defaultLang,
        },
      }),
    ),
  );
}

async function seedTaiwanArea(companyId: string, area: WorkAreaRow, passwordHash: string) {
  const root = await prisma.department.create({
    data: { companyId, name: "TW Command Center" },
  });
  const [be, fe, ops] = await Promise.all(
    ["Backend", "Frontend", "Operations"].map((name) =>
      prisma.department.create({
        data: { companyId, parentId: root.id, name: `TW ${name}` },
      }),
    ),
  );

  const admin = await prisma.employee.create({
    data: {
      companyId,
      deptId: root.id,
      email: "admin@demo.local",
      name: "Administrator",
      phone: formatPhone("tw", 1),
      passwordHash,
      role: Role.ADMIN,
      nationality: "tw",
      lang: "zh-TW",
      workAreaId: area.id,
    },
  });

  await prisma.employee.create({
    data: {
      companyId,
      deptId: root.id,
      email: "super@demo.local",
      name: "Super Admin",
      phone: formatPhone("tw", 0),
      passwordHash,
      role: Role.ADMIN,
      nationality: "tw",
      lang: "zh-TW",
    },
  });

  const managers = await Promise.all([
    prisma.employee.create({
      data: {
        companyId,
        deptId: be.id,
        email: "mgr.be@demo.local",
        name: "Backend Manager",
        phone: formatPhone("tw", 2),
        passwordHash,
        role: Role.MANAGER,
        nationality: "tw",
        lang: "zh-TW",
        workAreaId: area.id,
      },
    }),
    prisma.employee.create({
      data: {
        companyId,
        deptId: fe.id,
        email: "mgr.fe@demo.local",
        name: "Frontend Manager",
        phone: formatPhone("tw", 3),
        passwordHash,
        role: Role.MANAGER,
        nationality: "tw",
        lang: "zh-TW",
        workAreaId: area.id,
      },
    }),
    prisma.employee.create({
      data: {
        companyId,
        deptId: ops.id,
        email: "mgr.ops@demo.local",
        name: "Operations Manager",
        phone: formatPhone("tw", 4),
        passwordHash,
        role: Role.MANAGER,
        nationality: "tw",
        lang: "zh-TW",
        workAreaId: area.id,
      },
    }),
  ]);

  await Promise.all([
    prisma.department.update({ where: { id: be.id }, data: { managerId: managers[0].id } }),
    prisma.department.update({ where: { id: fe.id }, data: { managerId: managers[1].id } }),
    prisma.department.update({ where: { id: ops.id }, data: { managerId: managers[2].id } }),
  ]);

  const twStaffDistribution = [
    { deptId: be.id, prefix: "be", count: 7 },
    { deptId: fe.id, prefix: "fe", count: 7 },
    { deptId: ops.id, prefix: "ops", count: 6 },
  ];

  for (const group of twStaffDistribution) {
    for (let i = 1; i <= group.count; i++) {
      await prisma.employee.create({
        data: {
          companyId,
          deptId: group.deptId,
          email: `${group.prefix}${i}@demo.local`,
          name: `${group.prefix.toUpperCase()} Staff ${String(i).padStart(2, "0")}`,
          phone: formatPhone("tw", 100 + i + group.prefix.charCodeAt(0)),
          passwordHash,
          role: Role.EMPLOYEE,
          nationality: "tw",
          lang: "zh-TW",
          workAreaId: area.id,
        },
      });
    }
  }

  // [台灣廠區]：新增 10,000 名壓測員工
  const twLargeRecords = 10000;
  const twEmployeesData = [];
  const twDepartments = [be, fe, ops];

  for (let i = 1; i <= twLargeRecords; i++) {
    const targetDept = twDepartments[i % twDepartments.length];
    twEmployeesData.push({
      companyId,
      deptId: targetDept.id,
      email: `stress_tw_${i}@demo.local`,
      name: `台灣壓測員工_${i}`,
      phone: formatPhone("tw", 50000 + i),
      passwordHash,
      role: Role.EMPLOYEE,
      nationality: "tw",
      lang: "zh-TW",
      workAreaId: area.id,
    });
  }

  for (let i = 0; i < twEmployeesData.length; i += GLOBAL_CHUNK_SIZE) {
    const chunk = twEmployeesData.slice(i, i + GLOBAL_CHUNK_SIZE);
    await prisma.employee.createMany({ data: chunk, skipDuplicates: true });
  }
  console.log("台灣廠區 10,000 名員工全部新增成功！\n");

  return admin;
}

async function seedInternationalArea(
  companyId: string,
  area: WorkAreaRow,
  config: AreaSeedConfig,
  passwordHash: string,
  areaIndex: number,
) {
  const root = await prisma.department.create({
    data: { companyId, name: `${config.name} Command Center` },
  });

  const teamDepartments = await Promise.all(
    config.teams.map((team) =>
      prisma.department.create({
        data: { companyId, parentId: root.id, name: `${config.name} ${team}` },
      }),
    ),
  );

  const areaToken = normalizeCode(config.code);
  await prisma.employee.create({
    data: {
      companyId,
      deptId: root.id,
      email: `admin.${areaToken}@demo.local`,
      name: "Administrator",
      phone: formatPhone(config.countryCode, 1000 + areaIndex),
      passwordHash,
      role: Role.ADMIN,
      nationality: config.countryCode,
      lang: config.defaultLang,
      workAreaId: area.id,
    },
  });

  const mgrPrefixes = ["be", "fe", "ops"] as const;
  const managers = await Promise.all(
    teamDepartments.map((dept, idx) =>
      prisma.employee.create({
        data: {
          companyId,
          deptId: dept.id,
          email: `mgr.${mgrPrefixes[idx] ?? "ops"}.${areaToken}@demo.local`,
          name: `${config.teams[idx]} Manager`,
          phone: formatPhone(config.countryCode, 2000 + areaIndex * 10 + idx),
          passwordHash,
          role: Role.MANAGER,
          nationality: config.countryCode,
          lang: config.defaultLang,
          workAreaId: area.id,
        },
      }),
    ),
  );

  await Promise.all(
    teamDepartments.map((dept, idx) =>
      prisma.department.update({ where: { id: dept.id }, data: { managerId: managers[idx].id } }),
    ),
  );

  const staffPrefixes = ["be", "fe", "ops"] as const;
  for (let bucket = 0; bucket < teamDepartments.length; bucket++) {
    const dept = teamDepartments[bucket];
    const prefix = staffPrefixes[bucket] ?? "ops";
    for (let localIndex = 1; localIndex <= 7; localIndex++) {
      await prisma.employee.create({
        data: {
          companyId,
          deptId: dept.id,
          email: `${prefix}${localIndex}.${areaToken}@demo.local`,
          name: `${prefix.toUpperCase()} Staff ${String(localIndex).padStart(2, "0")}`,
          phone: formatPhone(config.countryCode, 3000 + areaIndex * 100 + bucket * 10 + localIndex),
          passwordHash,
          role: Role.EMPLOYEE,
          nationality: config.countryCode,
          lang: config.defaultLang,
          workAreaId: area.id,
        },
      });
    }
  }

  // 同步新增各廠區 10,000 名壓測員工
  const intLargeRecords = 10000;
  const intEmployeesData = [];

  for (let i = 1; i <= intLargeRecords; i++) {
    const targetDept = teamDepartments[i % teamDepartments.length];
    intEmployeesData.push({
      companyId,
      deptId: targetDept.id,
      email: `stress_${areaToken}_${i}@demo.local`,
      name: `${config.name}壓測員工_${i}`,
      phone: formatPhone(config.countryCode, 50000 + areaIndex * 20000 + i),
      passwordHash,
      role: Role.EMPLOYEE,
      nationality: config.countryCode,
      lang: config.defaultLang,
      workAreaId: area.id,
    });
  }

  for (let i = 0; i < intEmployeesData.length; i += GLOBAL_CHUNK_SIZE) {
    const chunk = intEmployeesData.slice(i, i + GLOBAL_CHUNK_SIZE);
    await prisma.employee.createMany({ data: chunk, skipDuplicates: true });
  }
  console.log(`廠區 [${config.name}] 10,000 名壓測員工分批完成導入！\n`);
}

async function main() {
  console.log("🌱 Seeding database...");

  // wipe in FK-safe order
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.report.deleteMany();
  await prisma.event.deleteMany();
  await prisma.employee.deleteMany();
  await prisma.workArea.deleteMany();
  await prisma.department.deleteMany();
  await prisma.company.deleteMany();

  const company = await prisma.company.create({
    data: { name: "TSMC Demo Co.", locale: "zh-TW" },
  });

  const pw = await bcrypt.hash("password123", 10);
  const workAreas = await createAreaWorkAreas();
  const areaByCode = new Map<string, WorkAreaRow>(
    (workAreas as WorkAreaRow[]).map((w) => [w.code, w]),
  );
  const twArea = areaByCode.get("tw");
  if (!twArea) throw new Error("tw work area not found");

  // 執行台灣廠區初始化
  const twAdmin = await seedTaiwanArea(company.id, twArea, pw);

  // 執行外國廠區初始化
  const otherAreas = AREA_CONFIGS.filter((cfg) => cfg.code !== "tw");
  for (const [idx, cfg] of otherAreas.entries()) {
    const area = areaByCode.get(cfg.code);
    if (!area) throw new Error(`work area ${cfg.code} not found`);
    await seedInternationalArea(company.id, area, cfg, pw, idx + 1);
  }

  // A realistic sample open event for the final demo.
  await prisma.event.create({
    data: {
      companyId: company.id,
      type: EventType.EARTHQUAKE,
      severity: EventSeverity.HIGH,
      title: "台灣新竹廠區地震安否確認",
      description: "新竹廠區震度達通報門檻，請所有同仁完成安否回報並留在安全區域。",
      scope: { all: true },
      createdBy: twAdmin.id,
    },
  });

  console.log(`================================================================`);
  console.log(`全球員工新增成功！`);
  console.log(`================================================================`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
