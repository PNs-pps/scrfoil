import React, { useState } from 'react';
import { StaffRole, StaffRoleProfile } from '../types';
import {
  getBootstrapAdminEmails,
  getRoleDisplayLabel,
  isBootstrapAdminEmail,
  normalizeEmail,
} from '../utils/auth';
import { confirmAction } from '../utils/confirmAction';
import { Check, Lock, Shield, Trash2, UserPlus, Users } from 'lucide-react';

interface StaffPermissionManagerProps {
  staffRoles: StaffRoleProfile[];
  currentUserEmail?: string | null;
  currentRole: StaffRole;
  onSaveStaffRole: (input: {
    email: string;
    displayName?: string;
    role: StaffRole;
    isActive: boolean;
  }) => Promise<void>;
  onDeleteStaffRole: (profile: StaffRoleProfile) => Promise<void>;
  showToast?: (text: string, type?: 'success' | 'error' | 'info') => void;
}

export const StaffPermissionManager: React.FC<StaffPermissionManagerProps> = ({
  staffRoles,
  currentUserEmail,
  currentRole,
  onSaveStaffRole,
  onDeleteStaffRole,
  showToast,
}) => {
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState<StaffRole>('staff');
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (currentRole !== 'admin') {
    return null;
  }

  const bootstrapAdmins = getBootstrapAdminEmails();

  const handleAddOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = normalizeEmail(newEmail);
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      showToast?.('กรุณากรอกอีเมลพนักงานให้ถูกต้อง', 'error');
      return;
    }
    if (isBootstrapAdminEmail(cleanEmail) && newRole !== 'admin') {
      showToast?.('บัญชีผู้ดูแลหลักของระบบต้องคงสิทธิ์ระดับ Admin เท่านั้น', 'info');
      return;
    }

    setIsSaving(true);
    try {
      await onSaveStaffRole({
        email: cleanEmail,
        displayName: newDisplayName.trim() || undefined,
        role: newRole,
        isActive: true,
      });
      setNewEmail('');
      setNewDisplayName('');
      setNewRole('staff');
      showToast?.(`บันทึกสิทธิ์ ${cleanEmail} เป็น ${getRoleDisplayLabel(newRole)} เรียบร้อย`, 'success');
    } catch (err: any) {
      showToast?.(`บันทึกสิทธิ์ไม่สำเร็จ: ${err?.message || 'ตรวจสอบสิทธิ์ Admin บน Cloud'}`, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRoleChange = async (profile: StaffRoleProfile, nextRole: StaffRole) => {
    if (isBootstrapAdminEmail(profile.email) && nextRole !== 'admin') {
      showToast?.('ไม่สามารถลดระดับผู้ดูแลหลักของระบบได้', 'info');
      return;
    }
    setBusyId(profile.id);
    try {
      await onSaveStaffRole({
        email: profile.email,
        displayName: profile.displayName,
        role: nextRole,
        isActive: profile.isActive,
      });
      showToast?.(`ปรับสิทธิ์ ${profile.email} เป็น ${nextRole.toUpperCase()} แล้ว`, 'success');
    } catch (err: any) {
      showToast?.(`เปลี่ยนสิทธิ์ไม่สำเร็จ: ${err?.message || err}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (profile: StaffRoleProfile) => {
    if (isBootstrapAdminEmail(profile.email)) {
      showToast?.('ไม่สามารถระงับผู้ดูแลหลักของระบบได้', 'info');
      return;
    }
    setBusyId(profile.id);
    try {
      await onSaveStaffRole({
        email: profile.email,
        displayName: profile.displayName,
        role: profile.role,
        isActive: !profile.isActive,
      });
      showToast?.(
        !profile.isActive
          ? `เปิดใช้งานสิทธิ์ของ ${profile.email} แล้ว`
          : `ระงับสิทธิ์ ${profile.email} ชั่วคราว (ลดระดับเป็น Visitor)`,
        'info'
      );
    } catch (err: any) {
      showToast?.(`อัปเดตสถานะไม่สำเร็จ: ${err?.message || err}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (profile: StaffRoleProfile) => {
    if (isBootstrapAdminEmail(profile.email)) {
      showToast?.('ไม่สามารถลบผู้ดูแลหลักของระบบได้', 'info');
      return;
    }
    const ok = await confirmAction({
      title: 'เพิกถอนสิทธิ์พนักงาน',
      message: `ต้องการลบ ${profile.email} ออกจากรายชื่อพนักงานที่มีสิทธิ์หรือไม่?\n\n(บัญชีนี้จะกลับสู่สิทธิ์ Visitor อ่านอย่างเดียวทันที)`,
      confirmLabel: 'ยืนยันเพิกถอนสิทธิ์',
    });
    if (!ok) return;

    setBusyId(profile.id);
    try {
      await onDeleteStaffRole(profile);
      showToast?.(`เพิกถอนสิทธิ์ ${profile.email} เรียบร้อยแล้ว`, 'info');
    } catch (err: any) {
      showToast?.(`ลบสิทธิ์ไม่สำเร็จ: ${err?.message || err}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-slate-900 text-amber-400 flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              จัดการสิทธิ์ทีมงาน (Admin / Staff / Visitor)
            </h3>
            <p className="text-xs text-slate-500">
              กำหนดระดับสิทธิ์ของแต่ละอีเมลบน Cloud Firestore และบันทึกลง Change Log อัตโนมัติทุกครั้งที่แก้ไข
            </p>
          </div>
        </div>
        <span className="text-[11px] font-bold text-slate-700 font-mono">
          เฉพาะ Admin
        </span>
      </div>

      {/* Role Level Legend */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-slate-900 text-white border border-slate-800 space-y-1">
          <div className="font-bold text-amber-300 flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5" />
            <span>Admin (ผู้ดูแลระบบ)</span>
          </div>
          <p className="text-[11px] text-slate-300 leading-relaxed">
            จัดการสต๊อก ลบรายการ เพิ่ม/เปลี่ยนสิทธิ์ Staff และดู Change Log ทั้งระบบรวมถึงส่งออก CSV
          </p>
        </div>
        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-1">
          <div className="font-bold text-emerald-900 flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            <span>Staff (พนักงานปฏิบัติการ)</span>
          </div>
          <p className="text-[11px] text-emerald-900/80 leading-relaxed">
            เพิ่มม้วน ตัดสต๊อก แก้ไข SO และดู Change Log เฉพาะงานสต๊อกและใบงาน SO
          </p>
        </div>
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-slate-500" />
            <span>Visitor (ผู้เข้าชม)</span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            อ่านดูหน้าสต๊อกและแดชบอร์ดอย่างเดียว ไม่สามารถบันทึกข้อมูลหรือเข้าดู Change Log ได้
          </p>
        </div>
      </div>

      {/* Add / Update Form */}
      <form
        onSubmit={handleAddOrUpdate}
        className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
      >
        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
          <UserPlus className="w-3.5 h-3.5 text-amber-600" />
          <span>เพิ่มอีเมลพนักงานใหม่ หรือกำหนดสิทธิ์ล่วงหน้า</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="email"
            required
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="อีเมล Google ของพนักงาน เช่น staff@gmail.com"
            className="sm:col-span-5 px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400"
          />
          <input
            type="text"
            value={newDisplayName}
            onChange={(e) => setNewDisplayName(e.target.value)}
            placeholder="ชื่อเล่น / แผนก (ไม่บังคับ)"
            className="sm:col-span-3 px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as StaffRole)}
            className="sm:col-span-2 px-3 py-2 text-xs font-bold bg-white border border-slate-200 rounded-xl text-slate-800"
          >
            <option value="staff">Staff</option>
            <option value="admin">Admin</option>
            <option value="visitor">Visitor</option>
          </select>
          <button
            type="submit"
            disabled={isSaving}
            className="sm:col-span-2 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {isSaving ? 'กำลังบันทึก...' : 'บันทึกสิทธิ์'}
          </button>
        </div>
      </form>

      {/* Protected Bootstrap Admins */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-700">ผู้ดูแลหลักของระบบ (Super Admin ถาวร)</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {bootstrapAdmins.map((adminEmail) => (
            <div
              key={adminEmail}
              className="flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50/60 border border-amber-200 text-xs"
            >
              <div className="min-w-0">
                <div className="font-mono font-bold text-slate-900 truncate">
                  {adminEmail}
                  {normalizeEmail(currentUserEmail) === adminEmail && (
                    <span className="ml-1.5 text-[10px] font-sans text-emerald-700">(บัญชีคุณ)</span>
                  )}
                </div>
                <div className="text-[11px] text-amber-900">Super Admin · ล็อกสิทธิ์ถาวรใน Rules</div>
              </div>
              <span className="font-mono text-[11px] font-bold text-slate-900">ADMIN</span>
            </div>
          ))}
        </div>
      </div>

      {/* Dynamic Directory Table */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-700">
          รายชื่อบัญชีที่กำหนดสิทธิ์เพิ่มเติม ({staffRoles.length} บัญชี)
        </div>
        {staffRoles.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
            ยังไม่มีรายชื่อพนักงานเพิ่มเติม — กรอกอีเมลด้านบนเพื่อเพิ่ม Staff หรือ Admin ได้ทันที
          </div>
        ) : (
          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                  <th className="py-2 px-3 font-bold">ชื่อ / อีเมล</th>
                  <th className="py-2 px-3 font-bold">ระดับสิทธิ์</th>
                  <th className="py-2 px-3 font-bold">สถานะ</th>
                  <th className="py-2 px-3 font-bold">แก้ไขล่าสุดโดย</th>
                  <th className="py-2 px-3 font-bold text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staffRoles.map((profile) => {
                  const isBootstrap = isBootstrapAdminEmail(profile.email);
                  const isBusy = busyId === profile.id;
                  return (
                    <tr key={profile.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">
                          {profile.displayName || profile.email.split('@')[0]}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{profile.email}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          disabled={isBootstrap || isBusy}
                          value={profile.role}
                          onChange={(e) => handleRoleChange(profile, e.target.value as StaffRole)}
                          className="px-2.5 py-1 text-xs font-bold bg-white border border-slate-200 rounded-lg text-slate-800 disabled:opacity-60"
                        >
                          <option value="admin">Admin</option>
                          <option value="staff">Staff</option>
                          <option value="visitor">Visitor</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          disabled={isBootstrap || isBusy}
                          onClick={() => handleToggleActive(profile)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer disabled:opacity-60 ${
                            profile.isActive
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {profile.isActive ? 'เปิดใช้งาน' : 'ระงับสิทธิ์'}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                        {profile.updatedBy}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {!isBootstrap && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDelete(profile)}
                            title="เพิกถอนสิทธิ์"
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
