import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { useAuthContext } from '../contexts/AuthContext';
import {
    PencilIcon,
    CameraIcon,
    CheckIcon,
    XMarkIcon,
    AcademicCapIcon,
    BuildingOfficeIcon,
    BriefcaseIcon,
    PhoneIcon,
    EnvelopeIcon,
    HashtagIcon,
    DevicePhoneMobileIcon,
    LinkIcon,
    ShareIcon,
    EllipsisVerticalIcon,
} from '@heroicons/react/24/outline';
import { FaLinkedin } from 'react-icons/fa';
import { toast } from 'react-hot-toast';
import { getRoleDisplayName } from '../lib/employeeRoles';
import AllocatedHoursTab from '../components/profile/AllocatedHoursTab';
import WorkingHoursTab from '../components/profile/WorkingHoursTab';
import PersonalTab from '../components/profile/PersonalTab';
import MyDocumentsTab from '../components/profile/MyDocumentsTab';
import MyContribution from '../components/MyContribution';
import SignatureProfileForm from '../components/signature/SignatureProfileForm';

// Default images if none provided
const DEFAULT_BANNER = 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?ixlib=rb-4.0.3&auto=format&fit=crop&w=2070&q=80';
const DEFAULT_AVATAR = 'https://ui-avatars.com/api/?background=random';

interface EmployeeProfile {
    id: number;
    display_name: string;
    photo_url: string;
    chat_background_image_url: string;
    mobile: string;
    phone: string;
    phone_ext: string;
    email: string;
    department_name: string;
    bonuses_role: string;
    official_name: string;
    school?: string;
    diplom?: string;
    linkedin_url?: string;
}

const MyProfilePage: React.FC = () => {
    const debugProfileRenderStart = performance.now();
    // #region agent log
    const debugProfileSlowLogs = useRef(0);
    useEffect(() => {
      const ms = Math.round(performance.now() - debugProfileRenderStart);
      const first = debugProfileSlowLogs.current === 0;
      if ((first || ms > 80) && debugProfileSlowLogs.current < 10) {
        debugProfileSlowLogs.current += 1;
        fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H25',location:'MyProfilePage.tsx:render',message:'profile render',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
      }
    });
    // #endregion
    const { user } = useAuthContext();
    const [searchParams] = useSearchParams();
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [profile, setProfile] = useState<EmployeeProfile | null>(null);
    const profileTabs = ['About', 'Personal', 'Working Hours', 'Allocated hours', 'Contribution', 'Documents', 'Email Signature'];
    const tabFromUrl = (() => {
      const raw = String(searchParams.get('tab') || '').trim().toLowerCase().replace(/[_]+/g, '-');
      if (!raw) return 'About';
      if (raw === 'working-hours' || raw === 'working hours' || raw === 'hours') return 'Working Hours';
      if (raw === 'allocated-hours' || raw === 'allocated hours' || raw === 'allocation') return 'Allocated hours';
      if (raw === 'email-signature' || raw === 'signature') return 'Email Signature';
      const match = profileTabs.find((tab) => tab.toLowerCase() === raw || tab.toLowerCase().replace(/\s+/g, '-') === raw);
      return match || 'About';
    })();
    const [activeTab, setActiveTab] = useState(tabFromUrl);
    const [showFloatingTabs, setShowFloatingTabs] = useState(false);
    const tabsRef = useRef<HTMLDivElement>(null);
    // State, not a ref: WorkingHoursTab needs to re-render once the node exists to portal into it.
    const [tabActionsSlot, setTabActionsSlot] = useState<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      setActiveTab(tabFromUrl);
    }, [tabFromUrl]);

    useEffect(() => {
      const handleScroll = () => {
        const tabs = tabsRef.current;
        setShowFloatingTabs(Boolean(tabs && tabs.getBoundingClientRect().bottom <= 48));
      };
      handleScroll();
      document.addEventListener('scroll', handleScroll, { passive: true, capture: true });
      window.addEventListener('resize', handleScroll);
      return () => {
        document.removeEventListener('scroll', handleScroll, true);
        window.removeEventListener('resize', handleScroll);
      };
    }, []);

    const selectProfileTab = (tab: string, scrollToContent = true) => {
      setActiveTab(tab);
      if (scrollToContent) {
        window.requestAnimationFrame(() => {
          contentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    };

    // Edit form state
    const [formData, setFormData] = useState({
        mobile: '',
        phone: '',
        phone_ext: '',
        display_name: '',
        official_name: '',
        school: '',
        diplom: '',
        linkedin_url: ''
    });

    const fileInputRef = useRef<HTMLInputElement>(null);
    const bannerInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (user) {
            fetchProfile();
        }
    }, [user]);

    const fetchProfile = async () => {
        try {
            setLoading(true);

            // Adding school and diplom to the select query (assuming columns exist as per user request)
            const { data: userData, error: userError } = await supabase
                .from('users')
                .select(`
          email,
          employee_id,
          tenants_employee!employee_id (
            id,
            display_name,
            photo_url,
            chat_background_image_url,
            mobile,
            phone,
            phone_ext,
            bonuses_role,
            official_name,
            school,
            diplom,
            linkedin_url,
            department_id,
            tenant_departement!department_id (
              name
            )
          )
        `)
                .eq('auth_id', user?.id)
                .single();

            if (userError) throw userError;

            if (userData && userData.tenants_employee) {
                const emp = userData.tenants_employee as any;

                // Convert school array to string for display (database stores as array)
                const schoolValue = Array.isArray(emp.school) && emp.school.length > 0
                    ? emp.school[0]
                    : (emp.school || '');

                const profileData = {
                    id: emp.id,
                    display_name: emp.display_name,
                    photo_url: emp.photo_url,
                    chat_background_image_url: emp.chat_background_image_url,
                    mobile: emp.mobile || '',
                    phone: emp.phone || '',
                    phone_ext: emp.phone_ext || '',
                    email: userData.email,
                    department_name: emp.tenant_departement?.name || 'General',
                    bonuses_role: emp.bonuses_role || 'Employee',
                    official_name: emp.official_name || emp.display_name,
                    school: schoolValue,
                    diplom: emp.diplom || '',
                    linkedin_url: emp.linkedin_url || ''
                };

                setProfile(profileData);
                setFormData({
                    mobile: profileData.mobile,
                    phone: profileData.phone,
                    phone_ext: profileData.phone_ext,
                    display_name: profileData.display_name,
                    official_name: profileData.official_name,
                    school: profileData.school,
                    diplom: profileData.diplom,
                    linkedin_url: profileData.linkedin_url || ''
                });
            }
        } catch (error) {
            console.error('Error fetching profile:', error);
            // Don't toast error immediately as columns might not exist yet
            // toast.error('Failed to load profile'); 
        } finally {
            setLoading(false);
        }
    };

    const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>, type: 'avatar' | 'banner') => {
        if (!event.target.files || event.target.files.length === 0 || !profile) {
            return;
        }

        const bucketName = 'My-Profile';
        const file = event.target.files[0];
        const fileExt = file.name.split('.').pop();
        const fileName = `${profile.id}_${type}_${Math.random()}.${fileExt}`;
        const filePath = `${fileName}`;

        setUploading(true);

        try {
            const { data, error: uploadError } = await supabase.storage
                .from(bucketName)
                .upload(filePath, file);

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from(bucketName)
                .getPublicUrl(filePath);

            const updateField = type === 'avatar' ? 'photo_url' : 'chat_background_image_url';

            const { error: dbError } = await supabase
                .from('tenants_employee')
                .update({ [updateField]: publicUrl })
                .eq('id', profile.id);

            if (dbError) throw dbError;

            setProfile(prev => prev ? ({ ...prev, [type === 'avatar' ? 'photo_url' : 'chat_background_image_url']: publicUrl }) : null);
            toast.success(`${type === 'avatar' ? 'Profile photo' : 'Cover image'} updated!`);

        } catch (error: any) {
            console.error('Error uploading image:', error);
            toast.error(`Failed to upload image: ${error.message || 'Unknown error'}`);
        } finally {
            setUploading(false);
        }
    };

    const handleSave = async () => {
        if (!profile) return;

        try {
            setUploading(true);

            // Convert school to array format (database expects character varying[])
            // If empty string, set to null; otherwise convert to array
            const schoolValue = formData.school?.trim()
                ? [formData.school.trim()]
                : null;

            const { error } = await supabase
                .from('tenants_employee')
                .update({
                    mobile: formData.mobile,
                    phone: formData.phone,
                    phone_ext: formData.phone_ext,
                    school: schoolValue,
                    diplom: formData.diplom || null,
                    linkedin_url: formData.linkedin_url || null
                })
                .eq('id', profile.id);

            if (error) throw error;

            setProfile(prev => prev ? ({ ...prev, ...formData }) : null);
            setIsEditing(false);
            toast.success('Profile updated successfully');
        } catch (error) {
            console.error('Error updating profile:', error);
            toast.error('Failed to update profile');
        } finally {
            setUploading(false);
        }
    };

    const handleLinkedInSync = async () => {
        // Mock LinkedIn Sync
        toast.promise(
            new Promise((resolve) => setTimeout(resolve, 2000)),
            {
                loading: 'Syncing with LinkedIn...',
                success: 'Synced successfully!',
                error: 'Could not sync.',
            }
        );
        // Here you would implement real OAuth or scraping logic
    };

    const handleShare = async () => {
        if (!profile) return;

        try {
            const linkPath = `my-profile/${profile.id}`;
            const fullUrl = `${window.location.origin}/${linkPath}`;
            const linkText = `${profile.official_name} Decker, Pex, Levi Law Offices`;

            // Save the link to the database
            const { error: updateError } = await supabase
                .from('tenants_employee')
                .update({ open_link: linkPath })
                .eq('id', profile.id);

            if (updateError) throw updateError;

            // Copy just the URL - the Open Graph tags will handle the preview
            await navigator.clipboard.writeText(fullUrl);
            toast.success('Profile link copied to clipboard!');
        } catch (error) {
            console.error('Error sharing profile:', error);
            toast.error('Failed to generate share link');
        }
    };

    const handleShareBusinessCard = async () => {
        if (!profile) return;

        try {
            const businessCardUrl = `${window.location.origin}/business-card/${profile.id}`;
            await navigator.clipboard.writeText(businessCardUrl);
            toast.success('Business card link copied to clipboard!');
        } catch (error) {
            console.error('Error sharing business card:', error);
            toast.error('Failed to copy business card link');
        }
    };

    const getRoleDisplay = (role: string) => getRoleDisplayName(role);

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50">
                <span className="loading loading-spinner loading-lg text-primary"></span>
            </div>
        );
    }

    if (!profile) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50">
                <div className="text-center">
                    <h2 className="text-2xl font-bold text-gray-800">Profile Not Found</h2>
                    <p className="text-gray-500 mt-2">Could not load employee profile details.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-0 w-full max-w-full min-w-0 overflow-x-hidden bg-[#ececec] flex flex-col">
            {/* Profile header — HR Management employee file layout, run full-bleed so the banner
                meets the app header with no gutter */}
            <div className="w-full">
                {/* No overflow-hidden: the month picker portaled into the tab row opens a dropdown
                    that has to escape this card. Nothing needs clipping now it is full-bleed. */}
                <div className="bg-white border-b border-gray-200 shadow-sm">
                    <div className="relative h-40 md:h-52 w-full">
                        <div
                            className="absolute inset-0 bg-cover bg-center"
                            style={{
                                backgroundImage: `url(${profile.chat_background_image_url || DEFAULT_BANNER})`,
                            }}
                        >
                            <div className="absolute inset-0 bg-black/20" />
                        </div>

                        {/* Logo */}
                        <div className="absolute top-4 left-4 md:top-6 md:left-6 z-20">
                            <img
                                src="/DPLOGO1.png"
                                alt="DPL Logo"
                                className="h-12 md:h-16 drop-shadow-lg"
                            />
                        </div>

                        {/* Profile actions — single dots menu (Share / Share Card / Edit) */}
                        <div className="absolute top-4 right-4 z-20">
                            {!isEditing && (
                                <div className="dropdown dropdown-end">
                                    <button
                                        type="button"
                                        tabIndex={0}
                                        className="btn btn-sm btn-circle bg-white/50 text-gray-800 hover:bg-white/70 backdrop-blur-md border border-white/60 shadow-md"
                                        aria-label="Profile actions"
                                    >
                                        <EllipsisVerticalIcon className="w-5 h-5" />
                                    </button>
                                    <ul
                                        tabIndex={0}
                                        className="dropdown-content menu bg-white/90 backdrop-blur-md rounded-xl z-[30] w-52 p-2 shadow-lg border border-white/60 mt-2"
                                    >
                                        <li>
                                            <button type="button" className="gap-2" onClick={handleShare}>
                                                <ShareIcon className="w-4 h-4" />
                                                Share
                                            </button>
                                        </li>
                                        <li>
                                            <button type="button" className="gap-2" onClick={handleShareBusinessCard}>
                                                <ShareIcon className="w-4 h-4" />
                                                Share Card
                                            </button>
                                        </li>
                                        <li>
                                            <button type="button" className="gap-2" onClick={() => setIsEditing(true)}>
                                                <PencilIcon className="w-4 h-4" />
                                                Edit Profile
                                            </button>
                                        </li>
                                    </ul>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="px-4 md:px-8 pb-5 -mt-14 md:-mt-16 flex flex-col sm:flex-row sm:items-end gap-4 relative z-10">
                        {/* Avatar overlaps the banner */}
                        <div className="relative group/avatar shrink-0">
                            <div className="w-28 h-28 md:w-36 md:h-36 rounded-full border-4 border-white shadow-xl overflow-hidden bg-white">
                                <img
                                    src={profile.photo_url || DEFAULT_AVATAR}
                                    alt={profile.official_name}
                                    className="w-full h-full object-cover"
                                />
                            </div>
                            <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 group-hover/avatar:opacity-100 transition-opacity cursor-pointer"
                                onClick={() => fileInputRef.current?.click()}
                            >
                                <CameraIcon className="w-6 h-6 md:w-8 md:h-8 text-white" />
                            </div>
                            <input
                                type="file"
                                ref={fileInputRef}
                                onChange={(e) => handleImageUpload(e, 'avatar')}
                                className="hidden"
                                accept="image/*"
                            />
                        </div>

                        <div className="flex-1 min-w-0 pb-1 text-center sm:text-left">
                            <h1 className="text-2xl md:text-3xl font-bold text-gray-900 truncate">{profile.official_name}</h1>
                            <p className="text-sm text-gray-500 truncate">
                                {[
                                    profile.department_name,
                                    getRoleDisplay(profile.bonuses_role),
                                    profile.email,
                                ]
                                    .filter(Boolean)
                                    .join(' · ') || '—'}
                            </p>
                        </div>
                    </div>

                    <div ref={tabsRef} className="px-4 md:px-8 flex items-center gap-4">
                        {/* Only the tabs scroll — the actions slot stays outside this overflow
                            container so dropdowns opened from it are not clipped. */}
                        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
                            {profileTabs.map((tab) => (
                                <button
                                    key={tab}
                                    type="button"
                                    onClick={() => selectProfileTab(tab)}
                                    className={`px-4 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition ${
                                        activeTab === tab
                                            ? 'border-emerald-600 text-emerald-800'
                                            : 'border-transparent text-gray-500 hover:text-gray-800'
                                    }`}
                                >
                                    {tab}
                                </button>
                            ))}
                        </div>
                        {/* Working Hours portals its month picker / Submit month / Calendar row
                            in here so those controls share the tab line. Empty on other tabs. */}
                        <div
                            ref={setTabActionsSlot}
                            className="flex shrink-0 items-center gap-2 py-2"
                        />
                    </div>
                </div>
            </div>

            {showFloatingTabs && (
                <div className="fixed left-1/2 top-12 z-[1000] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 rounded-full border border-gray-200 bg-white/95 px-4 shadow-lg backdrop-blur">
                    <div className="flex items-center justify-center gap-5 overflow-x-auto">
                        {profileTabs.map((tab) => (
                            <button
                                key={tab}
                                type="button"
                                className={`shrink-0 border-b-2 px-1 py-3 text-sm font-semibold whitespace-nowrap transition-colors ${
                                    activeTab === tab
                                        ? 'border-emerald-600 text-emerald-800'
                                        : 'border-transparent text-gray-500 hover:text-gray-900'
                                }`}
                                onClick={() => selectProfileTab(tab, false)}
                            >
                                {tab}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {/* Main Content Area */}
            <div
              ref={contentRef}
              className={`flex-1 w-full py-5 md:py-6 px-4 md:px-8 ${
                activeTab === 'Working Hours' || activeTab === 'Allocated hours' || activeTab === 'Personal' || activeTab === 'Documents' || activeTab === 'Contribution' || activeTab === 'Email Signature' ? '' : 'max-w-5xl mx-auto'
              }`}
            >
                {activeTab === 'About' && (
                    <div className="rounded-[18px] bg-white p-6 md:p-8 shadow-sm">
                        <div className="flex items-center justify-between mb-6 md:mb-8">
                            <h2 className="text-xl md:text-2xl font-bold text-gray-800">About</h2>
                        </div>

                        {/* About Content - 2 Columns on Desktop */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-16">
                            {/* Usage of grid-cols-2 makes it two columns. Added larger gap for separation. */}

                            {/* Left Column: Work & Education */}
                            <div className="space-y-4 md:space-y-6">
                                <h3 className="text-xs md:text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3 md:mb-4">Work & Education</h3>
                                {/* Role */}
                                <div className="flex items-start gap-3 md:gap-4">
                                    <div className="w-9 h-9 md:w-10 md:h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                        <BriefcaseIcon className="w-4 h-4 md:w-5 md:h-5 text-black" />
                                    </div>
                                    <div className="flex-1 pt-1">
                                        <p className="text-sm md:text-base text-gray-900 font-medium">
                                            {getRoleDisplay(profile.bonuses_role)} at <span className="font-bold">Decker, Pex, Levi</span>
                                        </p>
                                        <p className="text-xs md:text-sm text-gray-500">{profile.department_name} Department</p>
                                    </div>
                                </div>

                                {/* School */}
                                <div className="flex items-start gap-4">
                                    <div className="w-10 h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                        <AcademicCapIcon className="w-5 h-5 text-black" />
                                    </div>
                                    <div className="flex-1 pt-1">
                                        {profile.school ? (
                                            <p className="text-gray-900 font-medium">Studied at <span className="font-bold">{profile.school}</span></p>
                                        ) : (
                                            <p className="text-gray-400 italic">No school added</p>
                                        )}
                                    </div>
                                </div>

                                {/* Diploma */}
                                <div className="flex items-start gap-4">
                                    <div className="w-10 h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                        <BuildingOfficeIcon className="w-5 h-5 text-black" />
                                    </div>
                                    <div className="flex-1 pt-1">
                                        {profile.diplom ? (
                                            <p className="text-gray-900 font-medium">Holds a <span className="font-bold">{profile.diplom}</span></p>
                                        ) : (
                                            <p className="text-gray-400 italic">No diplom added</p>
                                        )}
                                    </div>
                                </div>
                            </div>


                            {/* Right Column: Contact Info */}
                            <div className="space-y-4 md:space-y-6">
                                <h3 className="text-xs md:text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3 md:mb-4">Contact Information</h3>

                                {/* Contact Info - Single column with more width */}
                                <div className="space-y-4 md:space-y-6 max-w-2xl">
                                    {/* Email */}
                                    <div className="flex items-start gap-3 md:gap-4">
                                        <div className="w-9 h-9 md:w-10 md:h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                            <EnvelopeIcon className="w-4 h-4 md:w-5 md:h-5 text-black" />
                                        </div>
                                        <div className="flex-1 pt-1">
                                            <p className="text-sm md:text-base text-gray-900 font-medium break-all">{profile.email}</p>
                                            <p className="text-xs md:text-sm text-gray-500">Email</p>
                                        </div>
                                    </div>

                                    {/* Mobile */}
                                    <div className="flex items-start gap-3 md:gap-4">
                                        <div className="w-9 h-9 md:w-10 md:h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                            <DevicePhoneMobileIcon className="w-4 h-4 md:w-5 md:h-5 text-black" />
                                        </div>
                                        <div className="flex-1 pt-1">
                                            {profile.mobile ? (
                                                <a href={`tel:${profile.mobile}`} className="text-sm md:text-base text-gray-900 font-medium hover:text-blue-600 hover:underline transition-colors">
                                                    {profile.mobile}
                                                </a>
                                            ) : (
                                                <p className="text-gray-400 italic text-sm md:text-base">Not set</p>
                                            )}
                                            <p className="text-xs md:text-sm text-gray-500">Mobile</p>
                                        </div>
                                    </div>

                                    {/* Phone */}
                                    <div className="flex items-start gap-3 md:gap-4">
                                        <div className="w-9 h-9 md:w-10 md:h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                            <PhoneIcon className="w-4 h-4 md:w-5 md:h-5 text-black" />
                                        </div>
                                        <div className="flex-1 pt-1">
                                            {profile.phone ? (
                                                <div className="text-sm md:text-base text-gray-900 font-medium">
                                                    <a href={`tel:${profile.phone}`} className="hover:text-blue-600 hover:underline transition-colors">
                                                        {profile.phone}
                                                    </a>
                                                    {profile.phone_ext && <span className="text-gray-400 font-normal ml-2">Ext: {profile.phone_ext}</span>}
                                                </div>
                                            ) : (
                                                <p className="text-gray-400 italic text-sm md:text-base">Not set</p>
                                            )}
                                            <p className="text-xs md:text-sm text-gray-500">Office Phone</p>
                                        </div>
                                    </div>

                                    {/* LinkedIn URL */}
                                    <div className="flex items-start gap-3 md:gap-4">
                                        <div className="w-9 h-9 md:w-10 md:h-10 rounded-full bg-white shadow-md flex items-center justify-center shrink-0 border border-gray-100">
                                            <FaLinkedin className="w-4 h-4 md:w-5 md:h-5 text-black" />
                                        </div>
                                        <div className="flex-1 pt-1">
                                            {profile.linkedin_url ? (
                                                <a href={profile.linkedin_url} target="_blank" rel="noopener noreferrer" className="text-sm md:text-base text-blue-600 hover:underline font-medium">
                                                    View linkedin profile
                                                </a>
                                            ) : (
                                                <p className="text-gray-400 italic text-sm md:text-base">No LinkedIn profile</p>
                                            )}
                                            <p className="text-xs md:text-sm text-gray-500">LinkedIn</p>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
                {activeTab === 'Working Hours' && profile?.id && (
                    <WorkingHoursTab
                      employeeId={profile.id}
                      employeeName={profile.official_name || profile.display_name}
                      headerActionsSlot={tabActionsSlot}
                    />
                )}
                {activeTab === 'Allocated hours' && profile?.id && (
                    <AllocatedHoursTab employeeId={profile.id} />
                )}
                {activeTab === 'Personal' && profile?.id && (
                    <PersonalTab employeeId={profile.id} />
                )}
                {activeTab === 'Documents' && profile?.id && (
                    <MyDocumentsTab
                      employeeId={profile.id}
                      employeeName={profile.official_name || profile.display_name}
                    />
                )}
                {activeTab === 'Email Signature' && profile?.id && (
                    <SignatureProfileForm
                      employeeId={profile.id}
                      employeeEmail={profile.email}
                    />
                )}
                {activeTab === 'Contribution' && profile?.id && (
                    <MyContribution
                      employeeId={profile.id}
                      employeeName={profile.official_name || profile.display_name}
                    />
                )}
                {activeTab !== 'About' && activeTab !== 'Personal' && activeTab !== 'Working Hours' && activeTab !== 'Allocated hours' && activeTab !== 'Documents' && activeTab !== 'Contribution' && activeTab !== 'Email Signature' && (
                    <div className="rounded-[18px] bg-white py-20 text-center text-gray-400 shadow-sm">
                        <HashtagIcon className="w-16 h-16 mx-auto mb-4 opacity-20" />
                        <p>This tab is a placeholder for visual demonstration.</p>
                    </div>
                )}
            </div>

            {/* Floating Cancel/Save — only while editing (contact buttons live on PublicProfilePage only) */}
            {isEditing && (
                <div className="fixed right-4 md:right-6 top-1/2 -translate-y-1/2 flex flex-col gap-3 md:gap-4 z-50">
                    <button
                        onClick={() => {
                            setIsEditing(false);
                            setFormData({
                                mobile: profile.mobile,
                                phone: profile.phone,
                                phone_ext: profile.phone_ext,
                                display_name: profile.display_name,
                                official_name: profile.official_name,
                                school: profile.school || '',
                                diplom: profile.diplom || '',
                                linkedin_url: profile.linkedin_url || ''
                            });
                        }}
                        className="btn btn-circle btn-md md:btn-lg bg-red-500 text-white border-none hover:bg-red-600 shadow-lg hover:scale-110 transition-transform"
                        disabled={uploading}
                        title="Cancel"
                    >
                        <XMarkIcon className="w-5 h-5 md:w-8 md:h-8" />
                    </button>
                    <button
                        onClick={handleSave}
                        className="btn btn-circle btn-md md:btn-lg bg-green-500 text-white border-none hover:bg-green-600 shadow-lg hover:scale-110 transition-transform"
                        disabled={uploading}
                        title="Save"
                    >
                        <CheckIcon className="w-5 h-5 md:w-8 md:h-8" />
                    </button>
                </div>
            )}

            {/* Edit Profile Modal */}
            {isEditing && typeof window !== 'undefined' && createPortal(
                <div
                    className={`fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm transition-opacity duration-300 ${isEditing ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
                    onClick={() => {
                        setIsEditing(false);
                        setFormData({
                            mobile: profile.mobile,
                            phone: profile.phone,
                            phone_ext: profile.phone_ext,
                            display_name: profile.display_name,
                            official_name: profile.official_name,
                            school: profile.school || '',
                            diplom: profile.diplom || '',
                            linkedin_url: profile.linkedin_url || ''
                        });
                    }}
                >
                    <div
                        className={`bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto m-4 transform transition-all duration-300 ${isEditing ? 'scale-100 opacity-100' : 'scale-95 opacity-0'}`}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between z-10">
                            <h2 className="text-2xl font-bold text-gray-900">Edit Profile</h2>
                            <button
                                onClick={() => {
                                    setIsEditing(false);
                                    setFormData({
                                        mobile: profile.mobile,
                                        phone: profile.phone,
                                        phone_ext: profile.phone_ext,
                                        display_name: profile.display_name,
                                        official_name: profile.official_name,
                                        school: profile.school || '',
                                        diplom: profile.diplom || '',
                                        linkedin_url: profile.linkedin_url || ''
                                    });
                                }}
                                className="btn btn-ghost btn-sm btn-circle"
                            >
                                <XMarkIcon className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Modal Content */}
                        <div className="p-6 space-y-6">
                            {/* Work & Education Section */}
                            <div>
                                <h3 className="text-lg font-semibold text-gray-800 mb-4">Work & Education</h3>
                                <div className="space-y-4">
                                    {/* School */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-2">
                                            School
                                        </label>
                                        <input
                                            type="text"
                                            className="input input-bordered w-full"
                                            placeholder="Add a school"
                                            value={formData.school}
                                            onChange={(e) => setFormData({ ...formData, school: e.target.value })}
                                        />
                                    </div>

                                    {/* Diploma */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-2">
                                            Diploma
                                        </label>
                                        <input
                                            type="text"
                                            className="input input-bordered w-full"
                                            placeholder="Add a diplom"
                                            value={formData.diplom}
                                            onChange={(e) => setFormData({ ...formData, diplom: e.target.value })}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Contact Information Section */}
                            <div>
                                <h3 className="text-lg font-semibold text-gray-800 mb-4">Contact Information</h3>
                                <div className="space-y-4">
                                    {/* Mobile */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-2">
                                            Mobile
                                        </label>
                                        <input
                                            type="text"
                                            className="input input-bordered w-full"
                                            placeholder="Mobile number"
                                            value={formData.mobile}
                                            onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                                        />
                                    </div>

                                    {/* Phone */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-2">
                                            Office Phone
                                        </label>
                                        <div className="flex gap-2">
                                            <input
                                                type="text"
                                                className="input input-bordered flex-1"
                                                placeholder="Office Phone"
                                                value={formData.phone}
                                                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                                            />
                                            <input
                                                type="text"
                                                className="input input-bordered w-24"
                                                placeholder="Ext"
                                                value={formData.phone_ext}
                                                onChange={(e) => setFormData({ ...formData, phone_ext: e.target.value })}
                                            />
                                        </div>
                                    </div>

                                    {/* LinkedIn */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-2">
                                            LinkedIn URL
                                        </label>
                                        <input
                                            type="text"
                                            className="input input-bordered w-full"
                                            placeholder="https://linkedin.com/in/..."
                                            value={formData.linkedin_url}
                                            onChange={(e) => setFormData({ ...formData, linkedin_url: e.target.value })}
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Modal Footer with Cancel and Save Buttons */}
                        <div className="sticky bottom-0 bg-white border-t border-gray-200 px-6 py-4 flex items-center justify-end gap-3">
                            <button
                                onClick={() => {
                                    setIsEditing(false);
                                    setFormData({
                                        mobile: profile.mobile,
                                        phone: profile.phone,
                                        phone_ext: profile.phone_ext,
                                        display_name: profile.display_name,
                                        official_name: profile.official_name,
                                        school: profile.school || '',
                                        diplom: profile.diplom || '',
                                        linkedin_url: profile.linkedin_url || ''
                                    });
                                }}
                                className="btn btn-ghost"
                                disabled={uploading}
                            >
                                <XMarkIcon className="w-5 h-5 mr-2" />
                                Cancel
                            </button>
                            <button
                                onClick={handleSave}
                                className="btn btn-primary"
                                disabled={uploading}
                            >
                                <CheckIcon className="w-5 h-5 mr-2" />
                                Save Changes
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default MyProfilePage;

