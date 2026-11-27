const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

const getAllUsers = async (req, res) => {
  const users = await prisma.user.findMany({
    select: {
      id: true, name: true, email: true, avatar: true, role: true,
      isChild: true, isActive: true, lastSeen: true, createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  res.json(users);
};

const createUser = async (req, res) => {
  const { name, email, password, role = 'MEMBER', isChild = false } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: { name, email, passwordHash, role, isChild },
    select: { id: true, name: true, email: true, role: true, isChild: true },
  });

  res.status(201).json(user);
};

const updateUser = async (req, res) => {
  const { id } = req.params;
  const { role, isChild, isActive, name } = req.body;

  const data = {};
  if (role !== undefined) data.role = role;
  if (isChild !== undefined) data.isChild = isChild;
  if (isActive !== undefined) data.isActive = isActive;
  if (name !== undefined) data.name = name;

  const user = await prisma.user.update({
    where: { id },
    data,
    select: { id: true, name: true, email: true, role: true, isChild: true, isActive: true },
  });

  res.json(user);
};

const deleteUser = async (req, res) => {
  const { id } = req.params;

  // Soft delete
  await prisma.user.update({ where: { id }, data: { isActive: false } });
  res.json({ success: true });
};

const getChildApprovals = async (req, res) => {
  const approvals = await prisma.childContactApproval.findMany({
    include: {
      child: { select: { id: true, name: true, avatar: true } },
      contact: { select: { id: true, name: true, avatar: true } },
    },
  });
  res.json(approvals);
};

const approveChildContact = async (req, res) => {
  const { childId, contactId } = req.body;
  const adminId = req.user.id;

  await prisma.childContactApproval.upsert({
    where: { childId_contactId: { childId, contactId } },
    update: { approvedBy: adminId },
    create: { childId, contactId, approvedBy: adminId },
  });

  res.json({ success: true });
};

const revokeChildContact = async (req, res) => {
  const { childId, contactId } = req.params;

  await prisma.childContactApproval.deleteMany({ where: { childId, contactId } });
  res.json({ success: true });
};

module.exports = {
  getAllUsers, createUser, updateUser, deleteUser,
  getChildApprovals, approveChildContact, revokeChildContact,
};
