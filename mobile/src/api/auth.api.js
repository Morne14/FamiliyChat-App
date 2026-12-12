import { supabase } from '../lib/supabase';

export const register = async ({ name, email, password, avatar }) => {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { name } },
  });
  if (error) throw error;
  // The auth trigger automatically creates the User record in familychat."User"
  // Return a user-like object so AuthContext can use it immediately
  const user = {
    id: data.user.id,
    email: data.user.email,
    name: name || email.split('@')[0],
    avatar: null,
    about: "Hey there! I'm using FamilyChat",
    role: 'MEMBER',
    isChild: false,
  };
  return { user, session: data.session };
};

export const login = async ({ email, password }) => {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { user: data.user, session: data.session };
};

export const logout = async () => {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
};

export const forgotPassword = async (email) => {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: 'familychat://reset-password',
  });
  if (error) throw error;
  return { message: 'Password reset email sent' };
};

export const resetPassword = async ({ password }) => {
  // User must already be in a valid session from the reset email deep link
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
  return { message: 'Password updated successfully' };
};
