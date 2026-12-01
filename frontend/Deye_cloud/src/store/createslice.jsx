
import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import API_BASE from "../pages/config";

const initialState = {
    list: [],
    loading: false,
    error: null
};

export const fetchdata = createAsyncThunk(
    "cloud/data",
    async (_, { rejectWithValue }) => {
        try {
            const token = localStorage.getItem("token");

            if (!token) {
                return rejectWithValue("Authentication token not found");
            }

            const res = await fetch(`${API_BASE}/sub-buildings`, {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                }
            });

            const data = await res.json();

            if (!res.ok) {
                return rejectWithValue(
                    data.message || `API Error: ${res.status}`
                );
            }

            if (!Array.isArray(data)) {
                return rejectWithValue(
                    data.message || "Invalid buildings response"
                );
            }

            return data;

        } catch (error) {
            return rejectWithValue(error.message);
        }
    }
);

const userslice = createSlice({
    name: "cloud",
    initialState,
    reducers: {},

    extraReducers: (builder) => {
        builder
            .addCase(fetchdata.pending, (state) => {
                state.loading = true;
                state.error = null;
            })

            .addCase(fetchdata.fulfilled, (state, action) => {
                state.loading = false;
                state.list = action.payload;
            })

            .addCase(fetchdata.rejected, (state, action) => {
                state.loading = false;
                state.error = action.payload || "Failed to fetch buildings";
                console.error("Buildings API Error:", state.error);
            });
    }
});

export default userslice.reducer;
