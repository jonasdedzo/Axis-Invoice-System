"use client";

import { useEffect, useState, useCallback } from "react";
import {
  fetchUsers,
  createUser,
  updateUser,
  deleteUser,
  type UserResponse,
} from "@/lib/api";
import {
  Users,
  Plus,
  Shield,
  ShieldOff,
  Trash2,
  Loader2,
  Mail,
  Lock,
  Eye,
  EyeOff,
  X,
  Key,
  AlertTriangle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";

export default function UsersPage() {
  const { isAdmin, user: currentUser } = useAuth();
  const [users, setUsers] = useState<UserResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Create dialog
  const [showCreate, setShowCreate] = useState(false);
  const [createEmail, setCreateEmail] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [createRole, setCreateRole] = useState("read_only");
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [showCreatePassword, setShowCreatePassword] = useState(false);

  // Reset password dialog
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [showResetPassword, setShowResetPassword] = useState(false);

  // Delete confirmation
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const loadUsers = useCallback(async () => {
    try {
      setLoading(true);
      const data = await fetchUsers();
      setUsers(data);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreateLoading(true);
    setCreateError(null);
    try {
      await createUser({ email: createEmail, password: createPassword, role: createRole });
      setShowCreate(false);
      setCreateEmail("");
      setCreatePassword("");
      setCreateRole("read_only");
      await loadUsers();
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : "Failed to create user");
    } finally {
      setCreateLoading(false);
    }
  }

  async function handleToggleRole(user: UserResponse) {
    const newRole = user.role === "admin" ? "read_only" : "admin";
    setActionLoading(user.id);
    try {
      await updateUser(user.id, { role: newRole });
      await loadUsers();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to update role");
    } finally {
      setActionLoading(null);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUserId) return;
    setResetLoading(true);
    setResetError(null);
    try {
      await updateUser(resetUserId, { password: resetPassword });
      setResetUserId(null);
      setResetPassword("");
    } catch (err: unknown) {
      setResetError(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setResetLoading(false);
    }
  }

  async function handleDelete() {
    if (!deleteId) return;
    setDeleteLoading(true);
    try {
      await deleteUser(deleteId);
      setDeleteId(null);
      await loadUsers();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to delete user");
    } finally {
      setDeleteLoading(false);
    }
  }

  if (!isAdmin) {
    return (
      <div className="w-full py-16 text-center">
        <ShieldOff className="w-16 h-16 text-[var(--text-muted)] mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-[var(--text-primary)]">Access Denied</h2>
        <p className="text-[var(--text-secondary)] mt-2">Only administrators can manage users.</p>
      </div>
    );
  }

  return (
    <div className="w-full py-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl gradient-bg flex items-center justify-center shadow-glow">
              <Users className="w-5 h-5 text-white" />
            </div>
            User Management
          </h1>
          <p className="text-sm text-[var(--text-tertiary)] mt-1">
            {users.length} user{users.length !== 1 ? "s" : ""} on the platform
          </p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white gradient-bg hover:opacity-90 transition-all shadow-md"
        >
          <Plus className="w-4 h-4" />
          Add User
        </button>
      </div>

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm mb-6">
          {error}
        </div>
      )}

      {/* Users table */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-[var(--primary)]" />
        </div>
      ) : users.length === 0 ? (
        <div className="text-center py-20">
          <Users className="w-16 h-16 text-[var(--text-muted)] mx-auto mb-4" />
          <p className="text-[var(--text-secondary)]">No users found. Add the first user to get started.</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-[var(--border)] shadow-sm overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-elevated)]">
                <th className="text-left px-6 py-3 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider">
                  Email
                </th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider">
                  Role
                </th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider">
                  Created
                </th>
                <th className="text-right px-6 py-3 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {users.map((u) => {
                const isSelf = currentUser?.user_id === u.id;
                const isProcessing = actionLoading === u.id;
                return (
                  <tr
                    key={u.id}
                    className={cn(
                      "hover:bg-[var(--surface-elevated)] transition-colors",
                      isSelf && "bg-[var(--primary-light)]"
                    )}
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <Mail className="w-4 h-4 text-[var(--text-muted)]" />
                        <span className="text-sm font-medium text-[var(--text-primary)]">
                          {u.email}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-semibold bg-[var(--primary)] text-white px-1.5 py-0.5 rounded-full">
                            YOU
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold",
                          u.role === "admin"
                            ? "bg-purple-100 text-purple-700"
                            : "bg-slate-100 text-slate-600"
                        )}
                      >
                        <Shield className="w-3 h-3" />
                        {u.role === "admin" ? "Admin" : "Read-only"}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-sm text-[var(--text-secondary)]">
                      {u.created_at
                        ? new Date(u.created_at).toLocaleDateString("en-GB", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })
                        : "—"}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-end gap-1">
                        {/* Toggle role */}
                        <button
                          onClick={() => handleToggleRole(u)}
                          disabled={isSelf || isProcessing}
                          title={
                            isSelf
                              ? "Cannot change own role"
                              : u.role === "admin"
                                ? "Demote to Read-only"
                                : "Promote to Admin"
                          }
                          className={cn(
                            "p-2 rounded-lg transition-all text-sm",
                            isSelf || isProcessing
                              ? "text-[var(--text-muted)] cursor-not-allowed"
                              : u.role === "admin"
                                ? "text-amber-600 hover:bg-amber-50"
                                : "text-purple-600 hover:bg-purple-50"
                          )}
                        >
                          {isProcessing ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : u.role === "admin" ? (
                            <ShieldOff className="w-4 h-4" />
                          ) : (
                            <Shield className="w-4 h-4" />
                          )}
                        </button>

                        {/* Reset password */}
                        <button
                          onClick={() => { setResetUserId(u.id); setResetPassword(""); setResetError(null); }}
                          title="Reset password"
                          className="p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] transition-all"
                        >
                          <Key className="w-4 h-4" />
                        </button>

                        {/* Delete */}
                        <button
                          onClick={() => setDeleteId(u.id)}
                          disabled={isSelf}
                          title={isSelf ? "Cannot delete own account" : "Delete user"}
                          className={cn(
                            "p-2 rounded-lg transition-all",
                            isSelf
                              ? "text-[var(--text-muted)] cursor-not-allowed"
                              : "text-red-500 hover:bg-red-50"
                          )}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Create User Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white rounded-2xl border border-[var(--border)] shadow-2xl w-full max-w-md animate-fade-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)]">
              <h3 className="text-lg font-semibold text-[var(--text-primary)]">Add New User</h3>
              <button
                onClick={() => { setShowCreate(false); setCreateError(null); }}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">Email</label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                  <input
                    type="email"
                    required
                    value={createEmail}
                    onChange={(e) => setCreateEmail(e.target.value)}
                    placeholder="user@company.com"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">Password</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                  <input
                    type={showCreatePassword ? "text" : "password"}
                    required
                    minLength={6}
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePassword(!showCreatePassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  >
                    {showCreatePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">Role</label>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setCreateRole("admin")}
                    className={cn(
                      "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-all",
                      createRole === "admin"
                        ? "bg-purple-50 border-purple-300 text-purple-700"
                        : "border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <Shield className="w-4 h-4" />
                    Admin
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateRole("read_only")}
                    className={cn(
                      "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-all",
                      createRole === "read_only"
                        ? "bg-slate-100 border-slate-300 text-slate-700"
                        : "border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <Eye className="w-4 h-4" />
                    Read-only
                  </button>
                </div>
              </div>
              {createError && (
                <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">
                  {createError}
                </div>
              )}
              <button
                type="submit"
                disabled={createLoading}
                className="w-full py-2.5 rounded-xl font-medium text-white gradient-bg hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-sm flex items-center justify-center gap-2"
              >
                {createLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                Create User
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetUserId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white rounded-2xl border border-[var(--border)] shadow-2xl w-full max-w-md animate-fade-in">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)]">
              <h3 className="text-lg font-semibold text-[var(--text-primary)]">Reset Password</h3>
              <button
                onClick={() => { setResetUserId(null); setResetError(null); }}
                className="p-1.5 rounded-lg hover:bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="p-6 space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                Set a new password for{" "}
                <span className="font-medium text-[var(--text-primary)]">
                  {users.find((u) => u.id === resetUserId)?.email}
                </span>
              </p>
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-1.5">New Password</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                  <input
                    type={showResetPassword ? "text" : "password"}
                    required
                    minLength={6}
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] focus:border-transparent text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword(!showResetPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  >
                    {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              {resetError && (
                <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">
                  {resetError}
                </div>
              )}
              <button
                type="submit"
                disabled={resetLoading}
                className="w-full py-2.5 rounded-xl font-medium text-white gradient-bg hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-sm flex items-center justify-center gap-2"
              >
                {resetLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                Reset Password
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white rounded-2xl border border-[var(--border)] shadow-2xl w-full max-w-sm animate-fade-in">
            <div className="p-6 text-center">
              <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mx-auto mb-4">
                <AlertTriangle className="w-6 h-6 text-red-600" />
              </div>
              <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-2">Delete User</h3>
              <p className="text-sm text-[var(--text-secondary)] mb-1">
                Are you sure you want to delete
              </p>
              <p className="text-sm font-medium text-[var(--text-primary)] mb-6">
                {users.find((u) => u.id === deleteId)?.email}?
              </p>
              <p className="text-xs text-red-600 mb-6">
                This action cannot be undone. The user will lose all access.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteId(null)}
                  className="flex-1 py-2.5 rounded-xl border border-[var(--border)] text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDelete}
                  disabled={deleteLoading}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
                >
                  {deleteLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
